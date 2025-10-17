const express = require('express');
const bodyParser = require('body-parser');
const session = require('express-session');
const http = require('http');
const { Server } = require("socket.io");
const fs = require('fs');
const path = require('path');
const multer = require('multer'); // Para subir archivos (imágenes)

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;

// --- Configuración de Sesión ---
const sessionMiddleware = session({
    secret: process.env.SESSION_SECRET || '1234',
    resave: false,
    saveUninitialized: true,
    cookie: { 
        secure: process.env.NODE_ENV === 'production', // Usar HTTPS en Render
        maxAge: 1000 * 60 * 60 * 24 // Sesión dura 24 horas
    }
});

app.use(sessionMiddleware);
io.engine.use(sessionMiddleware); // Permite a Socket.io acceder a la sesión

// --- Middleware y Archivos Estáticos ---
app.use(bodyParser.json());
// Servir archivos estáticos (HTML, CSS, JS, imágenes)
app.use(express.static('public'));
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));


// --- Configuración de Multer (Subida de Archivos) ---
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        // Guarda las imágenes subidas en la carpeta public/uploads
        const dir = path.join(__dirname, 'public/uploads');
        if (!fs.existsSync(dir)) fs.mkdirSync(dir);
        cb(null, dir);
    },
    filename: (req, file, cb) => {
        // Nombre de archivo único
        cb(null, Date.now() + '-' + file.originalname);
    }
});

const upload = multer({ storage: storage });

// --- Lógica de Persistencia de Mensajes ---
const DATA_FILE = 'messages.json';
const HOURS_TO_KEEP = 2; // Mensajes se borran después de 2 horas

function leerMensajes() {
    try {
        if (!fs.existsSync(DATA_FILE)) return [];
        return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    } catch (e) {
        console.error("Error al leer mensajes:", e);
        return [];
    }
}

function guardarMensajes(mensajes) {
    fs.writeFileSync(DATA_FILE, JSON.stringify(mensajes, null, 2));
}

// Función de Limpieza de Mensajes
function limpiarMensajes() {
    console.log("Iniciando limpieza de mensajes...");
    const mensajesActuales = leerMensajes();
    const horaLimite = Date.now() - (HOURS_TO_KEEP * 60 * 60 * 1000);
    
    // Filtra mensajes que son más recientes que la hora límite
    const mensajesFiltrados = mensajesActuales.filter(msg => 
        new Date(msg.date).getTime() > horaLimite
    );
    
    if (mensajesActuales.length !== mensajesFiltrados.length) {
        console.log(`Se eliminaron ${mensajesActuales.length - mensajesFiltrados.length} mensajes antiguos.`);
        guardarMensajes(mensajesFiltrados);
        // Opcional: Notificar a los clientes que los mensajes han sido limpiados
    } else {
        console.log("No hay mensajes para limpiar.");
    }
}

// Ejecutar la limpieza cada 30 minutos
setInterval(limpiarMensajes, 30 * 60 * 1000); 
limpiarMensajes(); // Ejecutar al inicio


// --- Rutas HTTP (REST API) ---

// 1. Obtener todos los mensajes
app.get('/api/messages', (req, res) => {
    res.json(leerMensajes());
});

// 2. Ruta de Registro/Login
app.post('/api/register', (req, res) => {
    const { username } = req.body;
    if (!username || username.length < 3) {
        return res.status(400).json({ error: 'El usuario debe tener al menos 3 caracteres.' });
    }
    // Asignar el nombre de usuario a la sesión
    req.session.username = username;
    res.json({ success: true, username: username });
});

// 3. Obtener el usuario actual
app.get('/api/user', (req, res) => {
    res.json({ username: req.session.username || null });
});

// 4. Subir Imagen
app.post('/api/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No se subió ningún archivo.' });
    }
    
    // Obtener el nombre de usuario de la sesión
    const username = req.session.username || 'Invitado';

    // Construir el mensaje de imagen
    const imageMessage = {
        user: username,
        type: 'image',
        url: '/uploads/' + req.file.filename,
        date: new Date().toISOString()
    };

    // Guardar y emitir el mensaje de imagen
    const mensajes = leerMensajes();
    mensajes.push(imageMessage);
    guardarMensajes(mensajes);
    io.emit('new message', imageMessage);

    res.json({ success: true, message: 'Imagen subida y enviada.', file: req.file.filename });
});

// --- Manejo de WebSockets (Socket.io) ---

io.on('connection', (socket) => {
    const username = socket.request.session.username || 'Invitado';
    console.log(`Usuario conectado: ${username} (${socket.id})`);

    // Escucha un mensaje de texto entrante
    socket.on('chat message', (msg) => {
        if (!msg || !username) return;

        const nuevoMensaje = {
            user: username,
            type: 'text',
            message: msg,
            date: new Date().toISOString()
        };

        // 1. Persistencia: Guardar el mensaje
        const mensajes = leerMensajes();
        mensajes.push(nuevoMensaje);
        guardarMensajes(mensajes);

        // 2. Tiempo Real: Emitir a TODOS los clientes conectados
        io.emit('new message', nuevoMensaje);
    });

    socket.on('disconnect', () => {
        console.log(`Usuario desconectado: ${username}`);
    });
});

server.listen(PORT, () => console.log(`Servidor corriendo en http://localhost:${PORT}`));