// Map Layers
const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap'
});

const satellite = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
});

const streets = L.tileLayer('https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
    attribution: '© OpenStreetMap contributors, Tiles style by Humanitarian OpenStreetMap Team'
});

// Overlays
let ndviLayer = L.tileLayer('', { 
    attribution: '© Google Earth Engine',
    opacity: 1.0,
    zIndex: 100
});

let trueColorLayer = L.tileLayer('', {
    attribution: '© Google Earth Engine',
    opacity: 1.0,
    zIndex: 90
});

const map = L.map('map', {
    center: [8.6572, 77.6757],
    zoom: 13,
    layers: [satellite]
});

const baseMaps = {
    "OpenStreetMap": osm,
    "Street Map": streets,
    "Satellite": satellite
};

const overlays = {
    "NDVI Colourmap": ndviLayer,
    "True Color": trueColorLayer
};

L.control.layers(baseMaps, overlays, { collapsed: false }).addTo(map);

// Legend visibility: show when NDVI Colourmap is active
map.on('overlayadd', function(e) {
    if (e.name === 'NDVI Colourmap') {
        document.querySelector('.map-legend').style.display = 'block';
    }
});

map.on('overlayremove', function(e) {
    if (e.name === 'NDVI Colourmap') {
        document.querySelector('.map-legend').style.display = 'none';
    }
});

// Hide legend initially
document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('.map-legend').style.display = 'none';
});

const markerGroup = L.layerGroup().addTo(map);
let activeIndex = -1;

let marker = L.marker([8.6572, 77.6757], {
    draggable: true,
    icon: L.icon({
        iconUrl: 'https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-green.png',
        shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/0.7.7/images/marker-shadow.png',
        iconSize: [25, 41],
        iconAnchor: [12, 41],
        popupAnchor: [1, -34],
        shadowSize: [41, 41]
    })
}).addTo(map);

marker.on('dragend', function(e) {
    const position = marker.getLatLng();
    document.getElementById('lat').value = position.lat.toFixed(4);
    document.getElementById('lon').value = position.lng.toFixed(4);
});

map.on('click', function(e) {
    marker.setLatLng(e.latlng);
    document.getElementById('lat').value = e.latlng.lat.toFixed(4);
    document.getElementById('lon').value = e.latlng.lng.toFixed(4);
});

// Initialize Lucide icons
lucide.createIcons();

// --- WebSocket Sync ---
let ws;
const statusCircle = document.getElementById('connectionStatus');
const statusText = document.getElementById('statusText');

function connectWebSocket() {
    ws = new WebSocket(`ws://${window.location.hostname || 'localhost'}:8000/ws`);
    
    ws.onopen = () => {
        statusCircle.classList.add('online');
        statusCircle.classList.remove('offline');
        statusText.innerText = "System Active";
    };

    ws.onerror = (e) => {
        console.error("WebSocket Connection Error:", e);
        statusCircle.classList.add('offline');
        statusText.innerText = "Sync Link Error";
    };

    ws.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            console.log("WebSocket Data Received:", data);
            
            if (data.metadata) {
                updateSoilInputs(data.metadata);
                
                // Sync Location List
                if (data.metadata.locations) {
                    locations = data.metadata.locations.map((l, i) => ({ ...l, id: Date.now() + i }));
                    renderLocations();
                    updateMarkers();
                }
            }

            if (data.results && Array.isArray(data.results) && data.results.length > 0) {
                analysisResults = data.results; 
                focusLocation(0);
                console.log("UI Refreshed with Analysis Results.");
            }
        } catch (e) {
            console.error("WS Parse Error:", e);
        }
    };
    ws.onclose = () => {
        statusCircle.classList.add('offline');
        statusCircle.classList.remove('online');
        statusText.innerText = "Offline - Reconnecting...";
        setTimeout(connectWebSocket, 5000);
    };
}

function updateSoilInputs(m) {
    if (!m) return;
    try {
        console.log("Syncing Soil Inputs:", m);
        const fields = {
            'startDate': m.start_date,
            'endDate': m.end_date,
            'presentDate': m.present_date,
            'geeProject': m.gee_project_id,
            'weatherKey': m.weather_api_key,
            'soilN': m.n,
            'soilP': m.p,
            'soilK': m.k,
            'soilPH': m.ph,
            'soilCond': m.conductivity,
            'soilTemp': m.soil_temp,
            'treeRadius': m.tree_radius
        };
        Object.keys(fields).forEach(id => {
            const val = fields[id];
            if (val !== undefined && val !== null) {
                const el = document.getElementById(id);
                if (el) { 
                    el.value = val; 
                    el.classList.add('sync-active'); 
                    setTimeout(() => el.classList.remove('sync-active'), 2000); 
                }
            }
        });
    } catch (err) {
        console.error("Final Sync Error:", err);
    }
}
connectWebSocket();

// --- Multi-Location Management ---
let locations = [];
let analysisResults = [];
const locationTableBody = document.getElementById('locationTableBody');
const syncBanner = document.getElementById('syncBanner');
const syncCount = document.getElementById('syncCount');

function addLocation(lat, lon) {
    const loc = { lat: parseFloat(lat), lon: parseFloat(lon), id: Date.now() };
    locations.push(loc);
    renderLocations();
}

function renderLocations() {
    if (locations.length > 0) {
        syncBanner.classList.remove('status-hidden');
        syncCount.innerText = locations.length;
    } else {
        syncBanner.classList.add('status-hidden');
    }

    locationTableBody.innerHTML = locations.map((loc, index) => `
        <tr class="${index === activeIndex ? 'active' : ''}" onclick="focusLocation(${index})">
            <td>${loc.lat.toFixed(6)}</td>
            <td>${loc.lon.toFixed(6)}</td>
            <td style="text-align: right;">
                <button class="remove-btn-small" onclick="event.stopPropagation(); removeLocation(${loc.id})">
                    <i data-lucide="trash-2"></i>
                </button>
            </td>
        </tr>
    `).join('');
    lucide.createIcons();
}

window.toggleSection = (id) => {
    const el = document.getElementById(id);
    el.style.display = (el.style.display === 'none' || el.style.display === '') ? 'block' : 'none';
};

function updateMarkers() {
    markerGroup.clearLayers();
    
    if (locations.length >= 3) {
        // Draw Polygon for Farm Boundary
        const polyCoords = locations.map(l => [l.lat, l.lon]);
        const farmPoly = L.polygon(polyCoords, {
            color: '#4ade80',
            fillColor: '#4ade80',
            fillOpacity: 0.2,
            weight: 3,
            dashArray: '5, 10'
        }).addTo(markerGroup);
        
        // Also add small dots at vertices for clarity
        locations.forEach((loc, index) => {
            L.circleMarker([loc.lat, loc.lon], {
                radius: 4,
                fillColor: "#fff",
                color: "#4ade80",
                weight: 1,
                fillOpacity: 1
            }).addTo(markerGroup);
        });
        
        farmPoly.bindPopup(`Farm Boundary: ~${locations.length} points`);
    } else {
        // Draw individual markers
        locations.forEach((loc, index) => {
            const m = L.circleMarker([loc.lat, loc.lon], {
                radius: 8,
                fillColor: index === activeIndex ? "#4ade80" : "#94a3b8",
                color: "#fff",
                weight: 2,
                opacity: 1,
                fillOpacity: 0.8
            }).addTo(markerGroup);
            
            m.bindPopup(`Location ${index + 1}: ${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`);
            m.on('click', () => focusLocation(index));
        });
    }
}

window.focusLocation = (index) => {
    activeIndex = index;
    renderLocations();
    updateMarkers();

    if (analysisResults && Array.isArray(analysisResults) && analysisResults[index]) {
        const result = analysisResults[index];
        const loc = result.location;
        if (loc) {
            map.setView([loc.lat, loc.lon], 15);
            marker.setLatLng([loc.lat, loc.lon]);
            document.getElementById('lat').value = loc.lat;
            document.getElementById('lon').value = loc.lon;
        }
        
        if (result.error) {
            console.error(`Location ${index + 1} Error: ` + result.error);
            return;
        }
        updateUI(result);
    } else {
        const loc = locations[index];
        if (loc) {
            map.setView([loc.lat, loc.lon], 15);
            marker.setLatLng([loc.lat, loc.lon]);
            document.getElementById('lat').value = loc.lat;
            document.getElementById('lon').value = loc.lon;
        }
    }
};

window.removeLocation = (id) => {
    locations = locations.filter(loc => loc.id !== id);
    renderLocations();
};

document.getElementById('addLocationBtn').addEventListener('click', () => {
    const lat = document.getElementById('lat').value;
    const lon = document.getElementById('lon').value;
    addLocation(lat, lon);
});

// Chart Initialization
let trendChart = null;
let tempChart = null;

function initCharts(data) {
    const trendCtx = document.getElementById('trendChart').getContext('2d');
    const tempCtx = document.getElementById('tempChart').getContext('2d');
    
    // 1. Trend Chart (ARIMA/ARIMAX)
    if (trendChart) trendChart.destroy();
    
    // Combine historical and forecasts
    const histNdvi = data.historical.ndvi_series;
    const arima = data.forecasts.arima_trend;
    const arimax = data.forecasts.arimax_projection;
    const forecastSteps = arima.length;
    const labels = [...data.historical.months, ...Array(forecastSteps).fill('').map((_, i) => `F+${i+1}`)];

    trendChart = new Chart(trendCtx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Historical NDVI',
                    data: [...histNdvi, ...Array(forecastSteps).fill(null)],
                    borderColor: '#22c55e',
                    borderWidth: 2,
                    fill: false,
                    tension: 0.4
                },
                {
                    label: 'ARIMA Trend (NDVI)',
                    data: [...Array(histNdvi.length - 1).fill(null), histNdvi[histNdvi.length-1], ...(arima ?? [])],
                    borderColor: '#00f2fe',
                    borderDash: [5, 5],
                    borderWidth: 2,
                    fill: false
                },
                {
                    label: 'NDWI Forecast',
                    data: [...Array(histNdvi.length - 1).fill(null), data.revisit_snapshot.ndwi, ...(data.forecasts.ndwi_forecast ?? [])],
                    borderColor: '#4facfe',
                    borderDash: [5, 5],
                    borderWidth: 2,
                    fill: false
                },
                {
                    label: 'ARIMAX Projection',
                    data: [...Array(histNdvi.length - 1).fill(null), histNdvi[histNdvi.length-1], ...(arimax ?? [])],
                    borderColor: '#4ade80',
                    borderWidth: 2,
                    fill: true,
                    backgroundColor: 'rgba(74, 222, 128, 0.1)',
                    tension: 0.4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { labels: { color: '#94a3b8', font: { size: 10 } } } },
            scales: {
                y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8' } },
                x: { grid: { display: false }, ticks: { color: '#94a3b8', maxTicksLimit: 8 } }
            }
        }
    });

    // 2. Temp Chart (ERA5)
    if (tempChart) tempChart.destroy();
    tempChart = new Chart(tempCtx, {
        type: 'bar',
        data: {
            labels: data.historical.months,
            datasets: [{
                label: 'Avg Temperature (°C)',
                data: data.historical.temp_series,
                backgroundColor: 'rgba(248, 113, 113, 0.4)',
                borderColor: '#f87171',
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
                y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#94a3b8' } },
                x: { grid: { display: false }, ticks: { color: '#94a3b8', maxTicksLimit: 6 } }
            }
        }
    });
    
    // 3. Yield Chart
    const yieldCtx = document.getElementById('yieldChart').getContext('2d');
    if (window.charts && window.charts.yield) window.charts.yield.destroy();
    else if (!window.charts) window.charts = {};

    window.charts.yield = new Chart(yieldCtx, {
        type: 'bar',
        data: {
            labels: Array.from({length: 12}, (_, i) => `F+${i+1}`),
            datasets: [
                {
                    label: 'ARIMA Yield (T/ha)',
                    data: data.forecasts.yield_arima,
                    backgroundColor: 'rgba(74, 222, 128, 0.7)',
                    borderColor: '#4ade80',
                    borderWidth: 1,
                    borderRadius: 4
                },
                {
                    label: 'Linear Yield (T/ha)',
                    data: data.forecasts.yield_linear,
                    backgroundColor: 'rgba(251, 191, 36, 0.5)',
                    borderColor: '#fbbf24',
                    borderWidth: 1,
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { 
                legend: { display: true, labels: { color: '#94a3b8', font: { size: 10 } } } 
            },
            scales: {
                y: { 
                    grid: { color: 'rgba(255,255,255,0.05)' }, 
                    ticks: { color: '#94a3b8' }, 
                    title: { display: true, text: 'Tours/Hectare', color: '#94a3b8' } 
                },
                x: { grid: { display: false }, ticks: { color: '#94a3b8' } }
            }
        }
    });
}

// Analysis Logic
document.getElementById('analyzeBtn').addEventListener('click', async () => {
    const lat = document.getElementById('lat').value;
    const lon = document.getElementById('lon').value;
    
    // Use bulk list if entries exist, otherwise use single input
    let requestLocations = locations.map(l => ({ lat: parseFloat(l.lat), lon: parseFloat(l.lon) }));
    if (requestLocations.length === 0) {
        const pLat = parseFloat(lat);
        const pLon = parseFloat(lon);
        if (isNaN(pLat) || isNaN(pLon)) {
            alert("Please provide valid latitude and longitude.");
            loader.classList.add('hidden');
            return;
        }
        requestLocations = [{ lat: pLat, lon: pLon }];
    }

    const startDate = document.getElementById('startDate').value;
    const endDate = document.getElementById('endDate').value;
    const presentDate = document.getElementById('presentDate').value;
    const geeProjectRaw = document.getElementById('geeProject').value;
    const geeProject = geeProjectRaw.trim() || null;
    const weatherKey = document.getElementById('weatherKey').value;
    
    // Soil Params
    const nVal = parseFloat(document.getElementById('soilN').value);
    const pVal = parseFloat(document.getElementById('soilP').value);
    const kVal = parseFloat(document.getElementById('soilK').value);
    const phVal = parseFloat(document.getElementById('soilPH').value);
    const condVal = parseFloat(document.getElementById('soilCond').value);
    const tempVal = parseFloat(document.getElementById('soilTemp').value);
    
    const loader = document.getElementById('loader');
    loader.classList.remove('hidden');

    const payload = { 
        latitude: requestLocations.length > 0 ? requestLocations[0].lat : parseFloat(lat) || 0,
        longitude: requestLocations.length > 0 ? requestLocations[0].lon : parseFloat(lon) || 0,
        latitudes: requestLocations.map(l => l.lat),
        longitudes: requestLocations.map(l => l.lon),
        start_date: startDate, 
        end_date: endDate,
        present_date: presentDate,
        gee_project_id: geeProject || null,
        weather_api_key: weatherKey,
        n: isNaN(nVal) ? null : nVal,
        p: isNaN(pVal) ? null : pVal,
        k: isNaN(kVal) ? null : kVal,
        ph: isNaN(phVal) ? null : phVal,
        conductivity: isNaN(condVal) ? null : condVal,
        soil_temp: isNaN(tempVal) ? null : tempVal,
        tree_radius: parseFloat(document.getElementById('treeRadius').value) || 3.0
    };
    console.log("DEBUG: Sending Analysis Request:", payload);

    try {
        const response = await fetch('http://localhost:8000/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (!response.ok) {
            const errorData = await response.json().catch(() => ({}));
            throw new Error(errorData.detail || `Server Error (${response.status})`);
        }
        
        const data = await response.json();
        console.log("API Response Received:", data);

        if (data && data.results && Array.isArray(data.results) && data.results.length > 0) {
            // Find the first location that was successful
            const successfulResult = data.results.find(r => !r.error);
            const mainResult = successfulResult || data.results[0];
            
            if (mainResult) {
                analysisResults = data.results;
                updateUI(mainResult);
                renderLocations();
            }
        } else if (data && data.detail) {
            throw new Error(data.detail);
        } else {
            throw new Error("No results returned from server");
        }
    } catch (error) {
        console.error("Analysis Error:", error);
        alert("AgriIntel Error: " + error.message);
    } finally {
        loader.classList.add('hidden');
    }
});

function updateUI(data) {
    if (!data || !data.location || !data.revisit_snapshot) {
        console.warn("Incomplete data provided to updateUI:", data);
        return;
    }
    // Update Map
    map.setView([data.location.lat, data.location.lon], 14);
    marker.setLatLng([data.location.lat, data.location.lon]);

    // Update Metrics
    document.getElementById('ndviVal').innerText = (data.revisit_snapshot.ndvi ?? 0).toFixed(3);
    if (data.revisit_snapshot.date) {
        document.getElementById('snapshotDate').innerText = data.revisit_snapshot.date;
    } else {
        document.getElementById('snapshotDate').innerText = "--";
    }
    document.getElementById('ndwiVal').innerText = (data.revisit_snapshot.ndwi ?? 0).toFixed(3);
    document.getElementById('histNdviVal').innerText = (data.revisit_snapshot.mean_historical_ndvi ?? 0).toFixed(3);
    document.getElementById('stageVal').innerText = data.stage || "Unknown";
    
    // Yield Projection
    if (data.forecasts && (data.forecasts.yield_arima || data.forecasts.yield_forecast)) {
        const ySeries = data.forecasts.yield_arima || data.forecasts.yield_forecast;
        const arimaTotal = ySeries.reduce((a, b) => a + b, 0);
        document.getElementById('yieldVal').innerText = (arimaTotal ?? 0).toFixed(2) + ' T/ha';
        document.getElementById('yieldVal').title = "Based on ARIMA Trend";
    }

    // Update Layers
    if (data.revisit_snapshot.ndvi_tile) {
        ndviLayer.setUrl(data.revisit_snapshot.ndvi_tile);
        if (!map.hasLayer(ndviLayer)) map.addLayer(ndviLayer);
    }
    if (data.revisit_snapshot.true_color_tile) {
        trueColorLayer.setUrl(data.revisit_snapshot.true_color_tile);
    }

    // Update Progress Bars
    document.getElementById('ndviBar').style.width = (data.revisit_snapshot.ndvi * 100) + '%';
    document.getElementById('ndwiBar').style.width = (Math.abs(data.revisit_snapshot.ndwi) * 100) + '%';
    
    const canopy = data.revisit_snapshot.canopy_cover || 0;
    document.getElementById('canopyVal').innerText = canopy + "%";
    document.getElementById('canopyBar').style.width = canopy + "%";

    const treeCount = data.revisit_snapshot.tree_count || 0;
    const treeCountEl = document.getElementById('treeCountVal');
    if (treeCount > 0) {
        treeCountEl.innerText = "≈ " + treeCount;
    } else {
        treeCountEl.innerText = "None Detected";
        treeCountEl.style.fontSize = "0.9rem"; // Adjust for text length
    }

    // Area metric visibility
    const areaMetric = document.getElementById('areaMetric');
    if (data.is_polygon && data.area_m2) {
        areaMetric.style.display = 'block';
        const acres = (data.area_m2 / 4046.856).toFixed(2);
        document.getElementById('areaVal').innerText = `${Math.round(data.area_m2).toLocaleString()} m² (${acres} acres)`;
        document.getElementById('canopyVal').parentElement.querySelector('.label').innerText = "Avg. Canopy Cover";
    } else {
        areaMetric.style.display = 'none';
        document.getElementById('canopyVal').parentElement.querySelector('.label').innerText = "Canopy Cover";
    }

    // Update Weather
    const wc = data.weather ? data.weather.current : null;
    if (wc) {
        document.getElementById('weatherData').innerHTML = `
            <div class="weather-info">
                <div class="weather-item"><span>Temp</span>${wc.temp}°C</div>
                <div class="weather-item"><span>Wind</span>${wc.wind} m/s</div>
                <div class="weather-item"><span>Condition</span>${wc.condition}</div>
            </div>
        `;
    } else {
        document.getElementById('weatherData').innerHTML = '<div class="weather-info"><div class="weather-item">No weather data</div></div>';
    }

    const wt = data.weather ? data.weather.tomorrow : null;
    if (wt) {
        document.getElementById('forecastData').innerHTML = `
            <div class="weather-info">
                <div class="weather-item"><span>Temp</span>${wt.temp}°C</div>
                <div class="weather-item"><span>Condition</span>${wt.condition}</div>
            </div>
        `;
    } else {
        document.getElementById('forecastData').innerHTML = '<div class="weather-info"><div class="weather-item">No forecast</div></div>';
    }

    if (data.recommendations && data.recommendations.length > 0) {
        document.getElementById('recommendationsList').innerHTML = data.recommendations.map(rec => `
            <div class="alert" style="border-left-color: var(--accent); color: var(--text);">
                <i data-lucide="check-circle" style="width: 16px; height: 16px; margin-right: 6px; color: var(--accent); vertical-align: text-bottom; display: inline-block;"></i>
                ${rec}
            </div>
        `).join('');
    } else {
        document.getElementById('recommendationsList').innerHTML = `
            <div class="alert" style="color: var(--text-muted); border-left-color: var(--text-muted);">
                No specific recommendations available.
            </div>
        `;
    }

    if (data.soil_health && Object.keys(data.soil_health).length > 0) {
        document.getElementById('soilHealthList').innerHTML = Object.entries(data.soil_health).map(([key, detail]) => {
            const prettyKey = key.charAt(0).toUpperCase() + key.slice(1);
            const status = detail.status;
            let color = 'var(--text-muted)';
            if (status === "Neutral" || status === "Medium" || status === "Moderate" || status === "Optimal") color = '#22c55e'; // Green
            else if (status === "Acidic" || status === "Basic" || status === "High" || status === "Low") color = '#f59e0b'; // Yellow/Orange
            else if (status === "Very High" || status === "Very Low") color = '#ef4444'; // Red
            
            return `
                <div class="alert" style="border-left-color: ${color}; color: var(--text); padding: 0.8rem 1rem;">
                    <div style="display: flex; align-items: flex-start; justify-content: space-between; margin-bottom: 6px;">
                        <span style="font-weight: 600; text-transform: capitalize; display: flex; align-items: center; gap: 8px;">
                            ${prettyKey}
                            <span style="color: ${color}; font-weight: 600; padding: 2px 6px; border-radius: 4px; background: ${color}22; font-size: 0.75rem;">${status}</span>
                        </span>
                        <div style="font-size: 0.75rem; color: var(--text-muted); text-align: right;">
                            <strong>Value:</strong> ${detail.value} <br>
                            <strong>Range:</strong> ${detail.range}
                        </div>
                    </div>
                    <div style="font-size: 0.75rem; margin-bottom: 6px; color: var(--text-muted);">
                        <strong>Full Scale:</strong> ${detail.scale || 'N/A'}
                    </div>
                    ${detail.recommendation ? `
                    <div style="font-size: 0.8rem; border-top: 1px dashed var(--border); padding-top: 6px; margin-top: 4px;">
                        <span style="color: var(--accent); font-weight: 600;">Recommendation:</span> ${detail.recommendation}
                    </div>` : ''}
                </div>
            `;
        }).join('');
    } else {
        document.getElementById('soilHealthList').innerHTML = `
            <div class="alert" style="color: var(--text-muted); border-left-color: var(--text-muted);">
                Soil evaluation not available.
            </div>
        `;
    }

    initCharts(data);
    populateHistoryTable(data);
    populateForecastTable(data);
    
    if (window.lucide) {
        lucide.createIcons();
    }
}

function populateHistoryTable(data) {
    const tableBody = document.getElementById('historyTableBody');
    if (!tableBody || !data.historical) return;

    const series = data.historical;
    tableBody.innerHTML = series.months.map((month, i) => {
        const ndvi = (series.ndvi_series && series.ndvi_series[i] != null) ? series.ndvi_series[i].toFixed(4) : '--';
        const ndwi = (series.ndwi_series && series.ndwi_series[i] != null) ? series.ndwi_series[i].toFixed(4) : '--';
        const temp = (series.temp_series && series.temp_series[i] != null) ? series.temp_series[i].toFixed(1) + '°C' : 'N/A';
        
        const nTile = (series.ndvi_tiles && series.ndvi_tiles[i]) ? series.ndvi_tiles[i] : '';
        const nThumb = (series.ndvi_thumbs && series.ndvi_thumbs[i]) ? series.ndvi_thumbs[i] : '';
        const rTile = (series.rgb_tiles && series.rgb_tiles[i]) ? series.rgb_tiles[i] : '';
        const rThumb = (series.rgb_thumbs && series.rgb_thumbs[i]) ? series.rgb_thumbs[i] : '';

        return `
            <tr>
                <td>${month}</td>
                <td class="ndvi-cell">${ndvi}</td>
                <td class="ndwi-cell" style="color: #38bdf8; font-weight: 600;">${ndwi}</td>
                <td class="temp-cell">${temp}</td>
                <td>
                    <div class="img-btn-group">
                        <button class="img-action-btn ndvi-lite" onclick="viewHistoricalLayer('${nTile}', '${nThumb}', 'NDVI', '${month}')" ${!nThumb ? 'disabled' : ''}>
                            <i data-lucide="image"></i> NDVI
                        </button>
                        <button class="img-action-btn rgb-lite" onclick="viewHistoricalLayer('${rTile}', '${rThumb}', 'RGB', '${month}')" ${!rThumb ? 'disabled' : ''}>
                            <i data-lucide="eye"></i> RGB
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).reverse().join('');
    
    if (window.lucide) lucide.createIcons();
}

function populateForecastTable(data) {
    const tableBody = document.getElementById('forecastTableBody');
    if (!tableBody || !data.forecasts || !data.historical || !data.historical.months) return;

    const forecasts = data.forecasts;
    const lastHistMonth = data.historical.months[data.historical.months.length - 1];
    
    // Generate future months
    let [year, month] = lastHistMonth.split('-').map(Number);
    
    tableBody.innerHTML = forecasts.arima_trend.map((ndvi, i) => {
        // Increment month
        month++;
        if (month > 12) {
            month = 1;
            year++;
        }
        const monthStr = `${year}-${month.toString().padStart(2, '0')}`;
        const ndviVal = (ndvi != null) ? ndvi.toFixed(4) : '--';
        const ndwi = (forecasts.ndwi_forecast && forecasts.ndwi_forecast[i] != null) ? forecasts.ndwi_forecast[i].toFixed(4) : '--';
        const yieldVal = (forecasts.yield_arima && forecasts.yield_arima[i] != null) ? forecasts.yield_arima[i].toFixed(2) + ' T/ha' : '--';

        return `
            <tr>
                <td>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span>${monthStr}</span>
                        <span class="badge">F+${i+1}</span>
                    </div>
                </td>
                <td class="ndvi-cell">${ndviVal}</td>
                <td style="color: #4facfe; font-weight: 600;">${ndwi}</td>
                <td style="color: #fbbf24; font-weight: 600;">${yieldVal}</td>
                <td>
                    <div class="img-btn-group">
                        <button class="img-action-btn ndvi-lite" onclick="viewHistoricalLayer('${data.revisit_snapshot.ndvi_tile}', '${data.revisit_snapshot.ndvi_thumb}', 'Predicted (Ref)', '${monthStr}')" ${!data.revisit_snapshot.ndvi_thumb ? 'disabled' : ''}>
                            <i data-lucide="image"></i> NDVI
                        </button>
                        <button class="img-action-btn rgb-lite" onclick="viewHistoricalLayer('${data.revisit_snapshot.true_color_tile}', '${data.revisit_snapshot.true_color_thumb}', 'RGB (Ref)', '${monthStr}')" ${!data.revisit_snapshot.true_color_thumb ? 'disabled' : ''}>
                            <i data-lucide="eye"></i> RGB
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

window.viewHistoricalLayer = (tileUrl, thumbUrl, type, month) => {
    // User requested to show the "picture" instead of updating the map
    if (thumbUrl) {
        openImageModal(thumbUrl, type, month);
    } else {
        alert(`No ${type} imagery available for ${month}`);
    }
};

function openImageModal(url, type, month) {
    const modal = document.getElementById('imageModal');
    const modalImg = document.getElementById('modalImage');
    const modalTitle = document.getElementById('modalTitle');
    const modalMonth = document.getElementById('modalMonth');
    const loader = modal.querySelector('.modal-loader');
    
    modalTitle.innerText = `Historical ${type} View`;
    modalMonth.innerText = `Month of ${month}`;
    
    // Reset image and show loader
    modalImg.style.opacity = '0';
    if (loader) loader.classList.remove('hidden');
    
    modalImg.onload = () => {
        modalImg.style.opacity = '1';
        if (loader) loader.classList.add('hidden');
    };
    
    modalImg.src = url;
    modal.style.display = "block";
}

// Modal Close logic
document.querySelector('.close-modal').onclick = () => {
    document.getElementById('imageModal').style.display = "none";
};

window.onclick = (event) => {
    const modal = document.getElementById('imageModal');
    if (event.target == modal) {
        modal.style.display = "none";
    }
};

// Initial Map Load
window.onload = () => {
    // Automatically trigger analysis on load
    console.log("Auto-triggering initial analysis...");
    document.getElementById('analyzeBtn').click();
};
