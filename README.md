# AgriIntel: Satellite-Driven Agricultural Insights Dashboard 🌾🛰️

AgriIntel is a professional-grade telemetry and forecasting dashboard for modern agriculture. By integrating **Google Earth Engine (GEE)**, **ERA5-Land** weather data, and **ARIMA/ARIMAX** predictive modeling, AgriIntel provides farmers and researchers with real-time satellite metrics and future-yield projections.

---

## 🚀 Key Features

- **Multi-Index Monitoring**: High-resolution tracking of **NDVI** (Vegetation Health) and **NDWI** (Water Stress).
- **Farm Boundary Analysis**: Automated polygon-based detection with acreage and canopy cover calculation.
- **Predictive Analytics**: Advanced 12-month forecasting using **ARIMA** and **ARIMAX** for NDVI and Yield trends.
- **Real-Time Weather Sync**: Live current weather and 24-hour forecasts via OpenWeather API.
- **Historical Imagery Explorer**: Interactive lookup for past satellite revisits and true-color thumbnails.
- **Soil Intelligence**: Nutrient-aware yield adjustments based on Nitrogen, Phosphorus, Potassium, and pH inputs.

---

## 🛠 Tech Stack

- **Backend**: FastAPI (Python), Google Earth Engine API, Scikit-learn, Statsmodels (ARIMA).
- **Frontend**: Vanilla JavaScript (ES6+), Leaflet.js (Mapping), Chart.js (Data Visualization).
- **Styling**: Modern CSS3 with Glassmorphism and Lucide Icons.

---

## 📁 Repository Structure

```text
├── main.py              # FastAPI Backend & GEE Business Logic
├── index.html           # Main UI Shell
├── script.js            # Frontend Logic, Mapping, and Charting
├── style.css            # Custom Premium Dashboard Styling
├── .gitignore           # Optimized for Python/JS deployments
└── requirements.txt      # Python Dependencies
```

---

## ⚙️ Installation & Setup

### 1. Prerequisites
- **Python 3.8+**
- **Google Earth Engine Account**: [Sign up here](https://earthengine.google.com/signup/)
- **OpenWeather API Key**: [Get it here](https://openweathermap.org/api)

### 2. Manual Installation
1. **Clone the repository**:
   ```bash
   git clone https://github.com/your-username/AgriIntel-Agriculture-Insights.git
   cd AgriIntel-Agriculture-Insights
   ```

2. **Install Dependencies**:
   ```bash
   pip install -r requirements.txt
   ```

3. **Authenticate GEE**:
   ```bash
   earthengine authenticate
   ```

### 3. Running the Application
```bash
python main.py
```
Access the dashboard at `http://localhost:8000`.

---

## 💡 How It Works

1. **Location Input**: Map clicks or bulk CSV uploads define the analysis region.
2. **Satellite Fetching**: The backend queries COPERNICUS/S2_SR_HARMONIZED for cloud-free median composites.
3. **Forecasting**: Statistical models analyze the last 12-24 months of data to project the next year of crop health.
4. **WebSocket Sync**: Results are broadcasted in real-time, allowing for live UI updates without page refreshes.

---

## 📜 License
This project is licensed under the **MIT License**. See `LICENSE` for details.

---

## 🙌 Acknowledgements
- **Google Earth Engine** for the satellite data.
- **Sentinel-2** (ESA) for high-resolution imagery.
- **Leaflet.js** for the mapping engine.
