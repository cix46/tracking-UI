require('dotenv').config();
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const session = require('express-session');
const http = require('http');
const WebSocket = require('ws');

const app = express();

// ============================================
// MIDDLEWARE CONFIGURATION
// ============================================
app.use(cors({
    origin: [
        process.env.FRONTEND_URL || 'https://api.cayirbilisim.com',
        'http://localhost:3000',
        'http://localhost:8000',
        'http://13.62.227.2:8082'
    ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit:  '10mb' }));

// Session Configuration
app.use(session({
    secret: process.env. SESSION_SECRET || 'default-secret-key',
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure:  process.env.NODE_ENV === 'production',
        maxAge:  24 * 60 * 60 * 1000, // 24 hours
        sameSite: 'lax'
    }
}));

// Traccar Configuration
const TRACCAR_URL = process.env.TRACCAR_URL || 'http://13.62.227.2:8082';
const API_BASE = `${TRACCAR_URL}/api`;

console.log('🚀 Starting Tracking Server.. .');
console.log(`📍 Traccar URL: ${TRACCAR_URL}`);
console.log(`🌐 Frontend URL: ${process.env. FRONTEND_URL}`);

// ============================================
// HEALTH CHECK
// ============================================
app.get('/health', (req, res) => {
    res.json({
        status: 'OK',
        timestamp: new Date().toISOString(),
        traccar:  TRACCAR_URL
    });
});

// ============================================
// TRACCAR SERVER INFO
// ============================================
app. get('/api/server/info', async (req, res) => {
    try {
        const response = await axios.get(`${API_BASE}/server`);
        res.json({
            success: true,
            version: response.data.version,
            timezone: response.data.attributes?. timezone || 'UTC',
            map: response.data.map,
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Sunucu bilgisi alınamadı',
            details: error.message
        });
    }
});

// ============================================
// AUTHENTICATION MIDDLEWARE
// ============================================
const checkAuth = (req, res, next) => {
    if (! req.session. user) {
        return res.status(401).json({
            success: false,
            error: 'Lütfen giriş yapınız'
        });
    }
    next();
};

// ============================================
// AUTH ENDPOINTS
// ============================================

// 1. EMAIL/PASSWORD LOGIN
app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                error: 'Email ve şifre gereklidir'
            });
        }

        // Traccar API'ye giriş
        const response = await axios.post(`${API_BASE}/session`, {
            email: email,
            password: password
        }, {
            validateStatus: function (status) {
                return status >= 200 && status < 500;
            }
        });

        if (response.status === 401) {
            return res.status(401).json({
                success: false,
                error: 'Email veya şifre yanlış'
            });
        }

        if (response.status !== 200) {
            return res.status(response.status).json({
                success: false,
                error: 'Giriş başarısız',
                details: response.data?. message || 'Bilinmeyen hata'
            });
        }

        const userData = response.data;

        // Session'a kaydet
        req.session. user = {
            id: userData.id,
            email: userData.email,
            name: userData.name || 'Kullanıcı',
            admin: userData.admin || false,
            readonly: userData.readonly || false,
            deviceReadonly: userData.deviceReadonly || false,
            attributes: userData.attributes || {},
            loginTime: new Date().toISOString()
        };

        res.json({
            success: true,
            message: 'Başarıyla giriş yapıldı',
            user: req.session.user
        });

    } catch (error) {
        console.error('Login Error:', error. message);
        res.status(500).json({
            success: false,
            error: 'Sunucu hatası',
            details: error.message
        });
    }
});

// 2. TOKEN LOGIN
app.post('/api/auth/token-login', async (req, res) => {
    try {
        const { token } = req.body;

        if (!token) {
            return res.status(400).json({
                success: false,
                error: 'Token gereklidir'
            });
        }

        // Token ile session oluştur
        const response = await axios.get(`${API_BASE}/session?token=${token}`, {
            validateStatus: function (status) {
                return status >= 200 && status < 500;
            }
        });

        if (response.status === 401) {
            return res.status(401).json({
                success: false,
                error: 'Token geçersiz veya süresi dolmuş'
            });
        }

        if (response.status !== 200) {
            return res.status(response.status).json({
                success: false,
                error: 'Token giriş başarısız'
            });
        }

        const userData = response.data;

        req.session.user = {
            id: userData.id,
            email: userData.email,
            name: userData.name || 'Kullanıcı',
            token: token,
            admin: userData.admin || false,
            readonly: userData.readonly || false,
            loginTime: new Date().toISOString()
        };

        res.json({
            success: true,
            message: 'Token ile giriş başarılı',
            user:  req.session.user
        });

    } catch (error) {
        console.error('Token Login Error:', error.message);
        res.status(500).json({
            success: false,
            error: 'Token giriş başarısız'
        });
    }
});

// 3. LOGOUT
app.post('/api/auth/logout', (req, res) => {
    req.session.destroy((err) => {
        if (err) {
            return res.status(500).json({ success: false, error: 'Çıkış başarısız' });
        }
        res.json({ success: true, message: 'Çıkış yapıldı' });
    });
});

// 4. USER SESSION CHECK
app.get('/api/auth/me', checkAuth, (req, res) => {
    res.json({
        success: true,
        user: req.session.user
    });
});

// ============================================
// DEVICE ENDPOINTS
// ============================================

// GET ALL DEVICES
app.get('/api/devices', checkAuth, async (req, res) => {
    try {
        const response = await axios.get(`${API_BASE}/devices`, {
            auth: {
                username: req.session. user.email,
                password: process.env. TRACCAR_PASSWORD || ''
            }
        });

        // Device'ları format et
        const devices = response. data.map(device => ({
            id: device.id,
            name: device.name,
            uniqueId: device.uniqueId,
            status: device.status || 'unknown',
            lastUpdate: device.lastUpdate,
            attributes: device.attributes || {},
            groupId: device.groupId,
            model: device.model || 'Unknown'
        }));

        res.json({
            success: true,
            count: devices.length,
            devices: devices
        });

    } catch (error) {
        console.error('Get Devices Error:', error.message);
        res.status(500).json({
            success: false,
            error: 'Araçlar alınamadı',
            details: error.message
        });
    }
});

// GET DEVICE BY ID
app.get('/api/devices/:deviceId', checkAuth, async (req, res) => {
    try {
        const { deviceId } = req.params;

        const response = await axios.get(`${API_BASE}/devices/${deviceId}`, {
            auth: {
                username: req. session.user.email,
                password: process.env.TRACCAR_PASSWORD || ''
            }
        });

        res.json({
            success: true,
            device: response.data
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Araç bilgisi alınamadı'
        });
    }
});

// ============================================
// POSITION ENDPOINTS
// ============================================

// GET LATEST POSITION
app.get('/api/positions/:deviceId', checkAuth, async (req, res) => {
    try {
        const { deviceId } = req.params;

        const response = await axios.get(`${API_BASE}/positions? deviceId=${deviceId}`, {
            auth: {
                username: req.session.user.email,
                password: process.env.TRACCAR_PASSWORD || ''
            }
        });

        if (response.data.length === 0) {
            return res.json({
                success: true,
                position: null,
                message: 'Konum bulunamadı'
            });
        }

        const position = response.data[0];

        res.json({
            success: true,
            position: {
                deviceId: position.deviceId,
                latitude: position. latitude,
                longitude: position. longitude,
                altitude: position. altitude || 0,
                speed: position.speed || 0,
                course: position.course || 0,
                accuracy: position.accuracy || 0,
                deviceTime: position.deviceTime,
                serverTime: position.serverTime,
                fixTime: position.fixTime,
                attributes: position.attributes || {}
            }
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Konum bilgisi alınamadı'
        });
    }
});

// GET ROUTE (HISTORY)
app.get('/api/reports/route', checkAuth, async (req, res) => {
    try {
        const { deviceId, from, to } = req.query;

        if (!deviceId || !from || ! to) {
            return res. status(400).json({
                success: false,
                error:  'deviceId, from ve to parametreleri gereklidir'
            });
        }

        const response = await axios.get(`${API_BASE}/reports/route`, {
            params: {
                deviceId: deviceId,
                from: from,
                to: to
            },
            auth: {
                username: req.session.user.email,
                password: process.env.TRACCAR_PASSWORD || ''
            }
        });

        res.json({
            success: true,
            count: response.data.length,
            route: response.data
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Rota bilgisi alınamadı',
            details: error.message
        });
    }
});

// GET EVENTS
app.get('/api/events', checkAuth, async (req, res) => {
    try {
        const { deviceId, from, to, type } = req.query;

        const params = {};
        if (deviceId) params.deviceId = deviceId;
        if (from) params.from = from;
        if (to) params.to = to;
        if (type) params.type = type;

        const response = await axios.get(`${API_BASE}/events`, {
            params: params,
            auth: {
                username: req.session. user.email,
                password: process.env.TRACCAR_PASSWORD || ''
            }
        });

        res.json({
            success: true,
            count: response.data.length,
            events: response.data
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Olaylar alınamadı'
        });
    }
});

// ============================================
// GEOLOCATION ENDPOINT
// ============================================

// GET LATEST POSITIONS FOR ALL DEVICES
app.get('/api/positions', checkAuth, async (req, res) => {
    try {
        const response = await axios.get(`${API_BASE}/positions`, {
            auth: {
                username: req.session.user. email,
                password: process. env.TRACCAR_PASSWORD || ''
            }
        });

        const positions = response.data.map(pos => ({
            deviceId: pos.deviceId,
            latitude: pos.latitude,
            longitude: pos.longitude,
            altitude: pos.altitude || 0,
            speed: pos. speed || 0,
            course: pos.course || 0,
            deviceTime: pos.deviceTime
        }));

        res.json({
            success: true,
            count: positions.length,
            positions: positions
        });

    } catch (error) {
        res.status(500).json({
            success: false,
            error: 'Tüm konumlar alınamadı'
        });
    }
});

// ============================================
// ERROR HANDLING MIDDLEWARE
// ============================================
app.use((err, req, res, next) => {
    console.error('Error:', err);
    res.status(500).json({
        success: false,
        error: 'Sunucu hatası',
        message: err.message
    });
});

// 404 HANDLER
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: 'Endpoint bulunamadı',
        path: req.path
    });
});

// ============================================
// SERVER START
// ============================================
const PORT = process.env.PORT || 8082;
const LISTEN_HOST = process.env.LISTEN_HOST || '0.0.0.0';

app.listen(PORT, LISTEN_HOST, () => {
    console.log(`\n✅ Server başlatıldı`);
    console.log(`🌐 URL: http://${LISTEN_HOST}:${PORT}`);
    console.log(`📍 Traccar:  ${TRACCAR_URL}`);
    console.log(`💾 Environment: ${process.env.NODE_ENV}`);
    console.log(`\n✨ Hazır!  Giriş URL'si: http://${LISTEN_HOST}:${PORT}/health\n`);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});