import ee
import numpy as np
import requests
import datetime
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sklearn.linear_model import LinearRegression
from statsmodels.tsa.arima.model import ARIMA
import uvicorn
import json
from typing import Optional, List
import concurrent.futures
import asyncio
import threading

app = FastAPI()

# Enable CORS for frontend interaction
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve static files (HTML/JS/CSS)
app.mount("/static", StaticFiles(directory="."), name="static")

@app.get("/")
async def get_index():
    return FileResponse("index.html")

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    body = await request.body()
    print(f"DEBUG: 422 Validation Error at {request.url.path}")
    print(f"DEBUG: Error details: {exc.errors()}")
    return JSONResponse(
        status_code=422,
        content={"detail": exc.errors(), "body_received": body.decode()},
    )

# WebSocket connection manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        print(f"WS Client Connected. Total active: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            print(f"WS Client Disconnected. Remaining: {len(self.active_connections)}")

    async def broadcast(self, message: str):
        print(f"Broadcasting to {len(self.active_connections)} clients...")
        for connection in self.active_connections[:]:
            try:
                await connection.send_text(message)
            except Exception as e:
                print(f"Broadcast failed for a connection: {e}")
                if connection in self.active_connections:
                    self.active_connections.remove(connection)

manager = ConnectionManager()

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

# Initialize Earth Engine
def initialize_ee(project_id=None):
    try:
        if project_id:
            ee.Initialize(project=project_id)
        else:
            try:
                ee.Initialize()
            except:
                ee.Initialize(project='agriculture-insights')
        return True
    except Exception as e:
        print(f"Earth Engine initialization failed: {e}")
        return False

initialize_ee()

class Location(BaseModel):
    lat: float
    lon: float

class AnalysisRequest(BaseModel):
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    latitudes: Optional[list[float]] = None
    longitudes: Optional[list[float]] = None
    start_date: str
    end_date: str
    present_date: str
    gee_project_id: Optional[str] = None
    weather_api_key: Optional[str] = None
    n: Optional[float] = None
    p: Optional[float] = None
    k: Optional[float] = None
    ph: Optional[float] = None
    conductivity: Optional[float] = None
    soil_temp: Optional[float] = None
    tree_radius: Optional[float] = 3.0

def get_soil_multiplier(n, p, k, ph, cond):
    if all(v is None for v in [n, p, k, ph, cond]):
        return 1.0
    n_val = float(n) if n is not None else 350.0
    p_val = float(p) if p is not None else 16.5
    k_val = float(k) if k is not None else 200.0
    ph_val = float(ph) if ph is not None else 7.0
    cond_val = float(cond) if cond is not None else 3.0
    
    n_factor = (n_val * 2) / 2.471
    p_factor = (p_val * 0.2) / 2.471
    k_factor = (k_val * 2) / 2.471
    cond_factor = cond_val * 0.0001
    
    total_nutrients = n_factor + p_factor + k_factor
    nutrient_ratio = total_nutrients / 450.0
    ph_penalty = 0.1 if (ph_val < 6.5 or ph_val > 7.6) else 0
    multiplier = nutrient_ratio + cond_factor - ph_penalty
    return max(0.5, min(1.5, multiplier))

def analyze_soil_health_and_recs(ndvi, ndwi, n, p, k, ph, cond, weather, soil_temp=None):
    health = {}
    recs = []
    n_ndvi = float(ndvi) if ndvi is not None else None
    n_ndwi = float(ndwi) if ndwi is not None else None
    
    # Simple logic for soil health metrics
    if ph is not None:
        if ph < 6.5: health['ph'] = {"status": "Acidic", "value": ph}
        elif ph <= 7.6: health['ph'] = {"status": "Neutral", "value": ph}
        else: health['ph'] = {"status": "Basic", "value": ph}
    
    if cond is not None:
        health['conductivity'] = {"status": "Measured", "value": cond}
    
    if n is not None: health['nitrogen'] = {"status": "Available", "value": n}
    if p is not None: health['phosphorus'] = {"status": "Available", "value": p}
    if k is not None: health['potassium'] = {"status": "Available", "value": k}
    
    # Recommendations
    if n_ndvi is not None and n_ndvi < 0.3: recs.append("Low vegetation health detected.")
    if n_ndwi is not None and n_ndwi < -0.1: recs.append("Water stress detected.")
    
    if not recs: recs.append("Conditions appear optimal.")
    return health, recs

def maskCloudSentinel2(image):
    qa = image.select('QA60')
    cloudBitMask = 1 << 10
    circlesBitMask = 1 << 11
    mask = qa.bitwiseAnd(cloudBitMask).eq(0).And(qa.bitwiseAnd(circlesBitMask).eq(0))
    return image.updateMask(mask)

def get_sentinel_data(lat, lon, start_date, end_date, project_id=None, geometry=None):
    if project_id: initialize_ee(project_id)
    point = ee.Geometry.Point([lon, lat])
    region = geometry if geometry else point.buffer(100)
    
    collection = (
        ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
        .filterBounds(point.buffer(5000))
        .filterDate(start_date, end_date)
        .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 30))
        .map(maskCloudSentinel2)
    )
    
    if collection.size().getInfo() == 0:
        return None, None, None, None, None, None, None, None, None

    sentinel = collection.median()
    ndvi = sentinel.normalizedDifference(['B8', 'B4']).rename('NDVI')
    ndwi = sentinel.normalizedDifference(['B3', 'B8']).rename('NDWI')
    sentinel_with_indices = sentinel.addBands(ndvi).addBands(ndwi)
    
    latest_img = collection.sort('system:time_start', False).first()
    latest_date_ms = latest_img.get('system:time_start').getInfo()
    latest_date_str = datetime.datetime.fromtimestamp(latest_date_ms / 1000.0).strftime('%Y-%m-%d') if latest_date_ms else "Recent"

    viz_ndvi = {'min': 0, 'max': 1, 'palette': ['#e74c3c', '#f1c40f', '#2ecc71', '#27ae60']}
    viz_rgb = {'bands': ['B4', 'B3', 'B2'], 'min': 0, 'max': 3000, 'gamma': 1.4}
    
    ndvi_tile = ndvi.getMapId(viz_ndvi)['tile_fetcher'].url_format
    rgb_tile = sentinel.getMapId(viz_rgb)['tile_fetcher'].url_format
    
    thumb_region = point.buffer(1500).bounds()
    ndvi_thumb = ndvi.getThumbURL({'min': 0, 'max': 1, 'palette': viz_ndvi['palette'], 'dimensions': 256, 'region': geometry if geometry else thumb_region, 'format': 'png'})
    rgb_thumb = sentinel.getThumbURL({'bands': ['B4', 'B3', 'B2'], 'min': 0, 'max': 3000, 'dimensions': 256, 'region': geometry if geometry else thumb_region, 'format': 'png'})
    
    stats = sentinel_with_indices.reduceRegion(
        reducer=ee.Reducer.mean().combine(ee.Reducer.max(), sharedInputs=True),
        geometry=region, scale=10, maxPixels=1e9
    ).getInfo()
    
    ndvi_val = stats.get('NDVI_mean', 0)
    ndvi_max = stats.get('NDVI_max', 0)
    ndwi_val = stats.get('NDWI_mean', 0)
    
    # Historical mean
    hist_ndvi_val = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                    .filterBounds(point).filterDate('2020-01-01', end_date)
                    .map(maskCloudSentinel2)
                    .map(lambda img: img.normalizedDifference(['B8', 'B4']).rename('NDVI'))
                    .mean().reduceRegion(reducer=ee.Reducer.mean(), geometry=region, scale=20).getInfo().get('NDVI', 0))
    
    return ndvi_val, ndvi_max, ndwi_val, hist_ndvi_val, ndvi_tile, rgb_tile, latest_date_str, ndvi_thumb, rgb_thumb

def get_historical_data(lat, lon, present_date_str, duration_months, geometry=None):
    point = ee.Geometry.Point([lon, lat])
    end_date = ee.Date(present_date_str)
    start_date = end_date.advance(-duration_months, 'month')
    
    full_col = (ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                .filterBounds(point.buffer(3000)).filterDate(start_date, end_date)
                .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 60))
                .map(maskCloudSentinel2)
                .map(lambda img: img.addBands(img.normalizedDifference(['B8', 'B4']).rename('NDVI')))
                .map(lambda img: img.addBands(img.normalizedDifference(['B3', 'B8']).rename('NDWI'))))
    
    era5_col = ee.ImageCollection("ECMWF/ERA5_LAND/MONTHLY_AGGR").filterBounds(point).filterDate(start_date, end_date).select('temperature_2m')
    
    def get_all_monthly_stats():
        months = ee.List.sequence(0, duration_months - 1)
        def process_month(m):
            m_start = start_date.advance(m, 'month')
            m_end = m_start.advance(1, 'month')
            s2_monthly = full_col.filterDate(m_start, m_end).median()
            temp_monthly = era5_col.filterDate(m_start, m_end).mean()
            stats_s2 = s2_monthly.reduceRegion(reducer=ee.Reducer.mean(), geometry=geometry if geometry else point.buffer(500), scale=50).getInfo()
            stats_temp = temp_monthly.reduceRegion(reducer=ee.Reducer.mean(), geometry=point, scale=1000).getInfo()
            ndvi_val = stats_s2.get('NDVI') if stats_s2.get('NDVI') is not None else 0.0
            ndwi_val = stats_s2.get('NDWI') if stats_s2.get('NDWI') is not None else 0.0
            return {'month': m_start.format('YYYY-MM').getInfo(), 'ndvi': ndvi_val, 'ndwi': ndwi_val, 'temp': stats_temp.get('temperature_2m')}
        return [process_month(i) for i in range(duration_months)]

    stats_list = get_all_monthly_stats()
    result_ndvi = [s['ndvi'] for s in stats_list]
    result_ndwi = [s['ndwi'] for s in stats_list]
    result_months = [s['month'] for s in stats_list]
    result_temp = [round(s['temp'] - 273.15, 2) if s['temp'] is not None else None for s in stats_list]

    # Tiles processing
    viz_ndvi = {'min': 0, 'max': 1, 'palette': ['#e74c3c', '#f1c40f', '#2ecc71', '#27ae60']}
    viz_rgb = {'bands': ['B4', 'B3', 'B2'], 'min': 0, 'max': 3000, 'gamma': 1.4}
    thumb_region = point.buffer(1500).bounds()
    
    def fetch_tiles(i):
        try:
            m_start = start_date.advance(i, 'month')
            m_imgs = full_col.filterDate(m_start, m_start.advance(1, 'month'))
            if m_imgs.size().getInfo() == 0: return "", "", "", ""
            median = m_imgs.median()
            return (median.select('NDVI').getMapId(viz_ndvi)['tile_fetcher'].url_format,
                    median.select(['B4','B3','B2']).getMapId(viz_rgb)['tile_fetcher'].url_format,
                    median.select('NDVI').getThumbURL({'min':0,'max':1,'palette':viz_ndvi['palette'],'dimensions':256,'region':thumb_region,'format':'png'}),
                    median.select(['B4','B3','B2']).getThumbURL({'min':0,'max':3000,'dimensions':256,'region':thumb_region,'format':'png'}))
        except: return "", "", "", ""

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as executor:
        tiles = list(executor.map(fetch_tiles, range(duration_months)))
    
    return result_ndvi, result_ndwi, result_temp, result_months, [t[0] for t in tiles], [t[1] for t in tiles], [t[2] for t in tiles], [t[3] for t in tiles]

def get_weather(lat, lon, api_key):
    if not api_key: return None
    try:
        r = requests.get(f"https://api.openweathermap.org/data/2.5/weather?lat={lat}&lon={lon}&appid={api_key}&units=metric", timeout=5).json()
        return {"temp": r["main"]["temp"], "condition": r["weather"][0]["description"]} if r.get("cod") == 200 else None
    except: return None

def get_weather_forecast(lat, lon, api_key):
    if not api_key: return None
    try:
        r = requests.get(f"https://api.openweathermap.org/data/2.5/forecast?lat={lat}&lon={lon}&appid={api_key}&units=metric", timeout=5).json()
        return {"temp": r["list"][8]["main"]["temp"], "condition": r["list"][8]["weather"][0]["description"]} if r.get("cod") == "200" else None
    except: return None

def estimate_yield_series(ndvi_series):
    return [round(float(v) * 15, 3) if v > 0.1 else 0.0 for v in ndvi_series]

def forecast_advanced(ndvi_ts, ndwi_ts, temp_ts, present_ndvi, present_ndwi, forecast_steps):
    import numpy as np
    def run_arima(ts):
        try:
            return ARIMA(np.array(ts), order=(1,1,0)).fit().forecast(steps=forecast_steps).tolist()
        except: return [0.5] * forecast_steps
        
    arima_ndvi = run_arima(ndvi_ts)
    yield_arima = estimate_yield_series(arima_ndvi)
    
    # Simple Linear Projection
    try:
        X = np.arange(len(ndvi_ts)).reshape(-1, 1)
        lr = LinearRegression().fit(X, np.array(ndvi_ts))
        X_future = np.arange(len(ndvi_ts), len(ndvi_ts) + forecast_steps).reshape(-1, 1)
        linear_trend = lr.predict(X_future).tolist()
    except:
        linear_trend = [v * 0.95 for v in arima_ndvi]
        
    return {
        "arima_trend": arima_ndvi,
        "arimax_projection": [v * 1.05 for v in arima_ndvi], # Simplified ARIMAX fallback
        "linear_trend": linear_trend,
        "yield_arima": yield_arima, 
        "yield_forecast": yield_arima,
        "ndwi_forecast": run_arima(ndwi_ts),
        "historical_ndvi": ndvi_ts, 
        "historical_temp": temp_ts
    }

def get_growth_stage(ndvi):
    if ndvi is None: return "Unknown"
    if ndvi < 0.3: return "Early Stage"
    if ndvi < 0.6: return "Vegetative"
    return "Peak Growth"

@app.post("/analyze")
def analyze(request: AnalysisRequest):
    results = []
    all_locations = []
    try:
        if request.latitudes and request.longitudes:
            all_locations = [Location(lat=l, lon=ln) for l, ln in zip(request.latitudes, request.longitudes)]
        elif request.latitude is not None:
            all_locations = [Location(lat=request.latitude, lon=request.longitude)]
        
        if not all_locations: raise HTTPException(status_code=400, detail="No locations provided")

        is_polygon = len(all_locations) >= 4
        multiplier = get_soil_multiplier(request.n, request.p, request.k, request.ph, request.conductivity)
        
        if is_polygon:
            coords = [[loc.lon, loc.lat] for loc in all_locations] + [[all_locations[0].lon, all_locations[0].lat]]
            poly = ee.Geometry.Polygon([coords])
            centroid = poly.centroid().getInfo()['coordinates']
            clon, clat = centroid[0], centroid[1]
            
            data = get_sentinel_data(clat, clon, request.start_date, request.end_date, request.gee_project_id, poly)
            if data[0] is None: raise HTTPException(status_code=404, detail="No data found")
            
            ndvi, ndvi_max, ndwi, hist_ndvi_mean = data[0], data[1], data[2], data[3]
            adj_ndvi = ndvi * multiplier if ndvi is not None else 0
            adj_ndwi = ndwi * multiplier if ndwi is not None else 0
            adj_hist_ndvi_mean = hist_ndvi_mean * multiplier if hist_ndvi_mean is not None else 0
            
            canopy_cover = round(max(0, min(100, (adj_ndvi - 0.1) / 0.7 * 100)), 1)
            tr = request.tree_radius or 3.0
            tree_area = 3.14159 * (tr ** 2)
            tree_count = int((canopy_cover / 100) * poly.area().getInfo() / tree_area) if tree_area > 0 else 0

            hist = get_historical_data(clat, clon, request.present_date, 12, poly)
            forecasts = forecast_advanced(hist[0], hist[1], hist[2], data[0], data[2], 12)
            weather = {"current": get_weather(clat, clon, request.weather_api_key), "tomorrow": get_weather_forecast(clat, clon, request.weather_api_key)}
            
            s_health, recs = analyze_soil_health_and_recs(adj_ndvi, adj_ndwi, request.n, request.p, request.k, request.ph, request.conductivity, weather)
            
            results.append({
                "location": {"lat": clat, "lon": clon}, "is_polygon": True, "area_m2": poly.area().getInfo(),
                "revisit_snapshot": {
                    "date": data[6], "ndvi": adj_ndvi, "ndwi": adj_ndwi, "mean_historical_ndvi": adj_hist_ndvi_mean,
                    "canopy_cover": canopy_cover, "tree_count": tree_count,
                    "ndvi_tile": data[4], "true_color_tile": data[5], "ndvi_thumb": data[7], "true_color_thumb": data[8]
                },
                "historical": {"months": hist[3], "ndvi_series": [v * multiplier for v in hist[0]], "temp_series": hist[2], "ndvi_tiles": hist[4], "rgb_tiles": hist[5]},
                "forecasts": forecasts, "soil_health": s_health, "recommendations": recs, "weather": weather, "stage": get_growth_stage(adj_ndvi)
            })
        else:
            for loc in all_locations:
                data = get_sentinel_data(loc.lat, loc.lon, request.start_date, request.end_date, request.gee_project_id)
                if data[0] is None: continue
                
                ndvi, ndvi_max, ndwi, hist_ndvi_mean = data[0], data[1], data[2], data[3]
                adj_ndvi = ndvi * multiplier if ndvi is not None else 0
                adj_ndwi = ndwi * multiplier if ndwi is not None else 0
                adj_hist_ndvi_mean = hist_ndvi_mean * multiplier if hist_ndvi_mean is not None else 0
                
                canopy_cover = round(max(0, min(100, (adj_ndvi - 0.1) / 0.7 * 100)), 1)
                tr = request.tree_radius or 3.0
                tree_area = 3.14159 * (tr ** 2)
                tree_count = int((canopy_cover / 100) * 10000 / tree_area) if tree_area > 0 else 0

                hist = get_historical_data(loc.lat, loc.lon, request.present_date, 12)
                forecasts = forecast_advanced(hist[0], hist[1], hist[2], data[0], data[2], 12)
                weather = {"current": get_weather(loc.lat, loc.lon, request.weather_api_key), "tomorrow": get_weather_forecast(loc.lat, loc.lon, request.weather_api_key)}
                s_health, recs = analyze_soil_health_and_recs(adj_ndvi, adj_ndwi, request.n, request.p, request.k, request.ph, request.conductivity, weather)
                results.append({
                    "location": {"lat": loc.lat, "lon": loc.lon}, "is_polygon": False,
                    "revisit_snapshot": {
                        "date": data[6], "ndvi": adj_ndvi, "ndwi": adj_ndwi, "mean_historical_ndvi": adj_hist_ndvi_mean,
                        "canopy_cover": canopy_cover, "tree_count": tree_count,
                        "ndvi_tile": data[4], "true_color_tile": data[5], "ndvi_thumb": data[7], "true_color_thumb": data[8]
                    },
                    "historical": {
                        "months": hist[3], 
                        "ndvi_series": [v * multiplier for v in hist[0]], 
                        "ndwi_series": [v * multiplier for v in hist[1]],
                        "temp_series": hist[2],
                        "ndvi_tiles": hist[4], "rgb_tiles": hist[5],
                        "ndvi_thumbs": hist[6], "rgb_thumbs": hist[7]
                    },
                    "forecasts": forecasts, "soil_health": s_health, "recommendations": recs, "weather": weather, "stage": get_growth_stage(adj_ndvi)
                })
    except Exception as e:
        print(f"Error during analysis: {e}")
        # Always return what we have so far along with metadata to prevent UI crash
        pass

    # WebSocket Broadcast in Background
    metadata = {
        "start_date": request.start_date, "end_date": request.end_date, "present_date": request.present_date,
        "gee_project_id": request.gee_project_id, "weather_api_key": request.weather_api_key,
        "locations": all_locations, "n": request.n, "p": request.p, "k": request.k, "ph": request.ph,
        "conductivity": request.conductivity, "soil_temp": request.soil_temp
    }
    
    def broadcast():
        asyncio.run(manager.broadcast(json.dumps(jsonable_encoder({"results": results, "metadata": metadata}))))
    threading.Thread(target=broadcast).start()
    
    return {"results": results, "metadata": metadata}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8000)
