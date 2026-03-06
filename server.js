const express = require('express');
const { WebSocketServer } = require('ws');
const { execSync, exec } = require('child_process');
const path = require('path');
const http = require('http');
const https = require('https');
const fs = require('fs');
const multer = require('multer');

const app = express();
const PORT = 3456;

// ─── ElevenLabs Config ───
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || 'sk_9edec1a7745cc45a1a1066b89359829abfe76e89e3084408';
const TTS_MODEL = 'eleven_turbo_v2_5';
const AUDIO_DIR = path.join(__dirname, 'public', 'audio');

if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });

// Unique voices per agent
const AGENT_VOICES = {
    user: 'ErXwobaYiN019PkySvjV', // Antoni — user's voice for script replay
    operationer: 'pNInz6obpgDQGcFmaJgB', // Adam — deep male
    accountant: 'VR6AewLTigWG4xSOukaG', // Arnold — crisp male
    designer: 'IKne3meq5aSn9XLyUdCD', // Charlie — casual male
    marketer: 'XB0fDUnXU5powFXDhCwa', // Charlotte — warm female
    coder: 'onwK4e9ZLuTAKqWW03F9', // Daniel — calm male
    researcher: 'N2lVS1w4EtoT3dr4eOWO', // Callum — analytical male
    writer: 'D38z5RcWu1voky8IGSuh', // Fin — expressive male
    planner: 'TX3LPaxmHKxFdv7VOQHJ', // Liam — steady male
};

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// Audio upload (user voice clips)
const upload = multer({ dest: AUDIO_DIR });
app.post('/upload-audio', upload.single('audio'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No audio file' });
    const ext = req.file.originalname.endsWith('.webm') ? '.webm' : '.wav';
    const newName = `user_${Date.now()}${ext}`;
    const newPath = path.join(AUDIO_DIR, newName);
    fs.renameSync(req.file.path, newPath);
    res.json({ url: `/audio/${newName}` });
    console.log(`🎙️ User audio saved: ${newName}`);
});

// Create HTTP server
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

// Agent configuration
const AGENTS = {
    operationer: { name: 'Memo', role: 'Operations Manager', color: '#00d4ff' },
    accountant: { name: 'Accountant', role: 'Financial Analyst', color: '#4caf50' },
    designer: { name: 'Designer', role: 'Creative Director', color: '#9c27b0' },
    marketer: { name: 'Aria', role: 'Marketing Strategist', color: '#f44336' },
    coder: { name: 'Coder', role: 'Software Engineer', color: '#ff9800' },
    researcher: { name: 'Researcher', role: 'Intelligence Analyst', color: '#2196f3' },
    writer: { name: 'Writer', role: 'Content Specialist', color: '#607d8b' },
    planner: { name: 'Planner', role: 'Strategy Architect', color: '#795548' }
};

// State
let meetingMode = false;
let ttsEnabled = true;

// ─── Script Mode ───
const SCRIPTS_DIR = path.join(__dirname, 'scripts');
if (!fs.existsSync(SCRIPTS_DIR)) fs.mkdirSync(SCRIPTS_DIR, { recursive: true });
let currentScript = null;
let scriptIndex = 0;
let liveLog = [];

function loadScript(name) {
    const file = path.join(SCRIPTS_DIR, `${name}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function saveScript(name, turns) {
    const file = path.join(SCRIPTS_DIR, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(turns, null, 2));
    console.log(`📝 Script saved: ${file} (${turns.length} turns)`);
}

function broadcast(data) {
    wss.clients.forEach(client => {
        if (client.readyState === 1) client.send(JSON.stringify(data));
    });
}

// ─── ElevenLabs TTS ───
async function generateTTS(text, agentId) {
    const voiceId = AGENT_VOICES[agentId] || AGENT_VOICES.operationer;
    const filename = `tts_${agentId}_${Date.now()}.mp3`;
    const filepath = path.join(AUDIO_DIR, filename);

    // Allow up to 2000 chars for full responses
    const maxChars = 2000;
    const ttsText = text.length > maxChars
        ? text.substring(0, maxChars) + '...'
        : text;

    return new Promise((resolve, reject) => {
        const payload = JSON.stringify({
            text: ttsText,
            model_id: TTS_MODEL,
            voice_settings: { stability: 0.5, similarity_boost: 0.75 }
        });

        const options = {
            hostname: 'api.elevenlabs.io',
            path: `/v1/text-to-speech/${voiceId}`,
            method: 'POST',
            headers: {
                'xi-api-key': ELEVENLABS_API_KEY,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                'Accept': 'audio/mpeg'
            }
        };

        const req = https.request(options, (res) => {
            if (res.statusCode !== 200) {
                let body = '';
                res.on('data', chunk => body += chunk);
                res.on('end', () => {
                    console.error(`🔊 TTS Error [${res.statusCode}]:`, body);
                    reject(new Error(`TTS failed: ${res.statusCode} - ${body}`));
                });
                return;
            }

            const file = fs.createWriteStream(filepath);
            res.pipe(file);
            file.on('finish', () => {
                file.close();
                console.log(`🔊 TTS generated: ${filename} (${ttsText.length} chars)`);
                resolve(`/audio/${filename}`);
            });
        });

        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

// ─── WebSocket Handler ───
wss.on('connection', (ws) => {
    console.log('🖥️  Mission Control client connected');
    ws.send(JSON.stringify({ type: 'init', agents: AGENTS, meetingMode, ttsEnabled }));

    ws.on('message', async (raw) => {
        const msg = JSON.parse(raw);

        // ─── Live Chat ───
        if (msg.type === 'chat') {
            const { agentId, message, userAudioUrl } = msg;
            if (!AGENTS[agentId]) {
                ws.send(JSON.stringify({ type: 'error', message: `Unknown agent: ${agentId}` }));
                return;
            }

            broadcast({ type: 'agent_status', agentId, status: 'thinking' });
            broadcast({ type: 'user_message', message, targetAgent: agentId });

            try {
                const cmd = `openclaw agent --agent "${agentId}" --message ${JSON.stringify(message)}`;
                exec(cmd, { maxBuffer: 2 * 1024 * 1024, timeout: 180000, env: { ...process.env } }, async (error, stdout, stderr) => {
                    let response = '';
                    if (stdout && stdout.trim()) response = stdout.trim();
                    else if (stderr && stderr.trim()) response = stderr.trim();
                    else if (error) response = `Agent encountered an error. Please try again.`;
                    else response = 'No response received.';

                    // Save to live log
                    liveLog.push({ agentId, userMessage: message, userAudioUrl: userAudioUrl || null, agentResponse: response });

                    broadcast({ type: 'agent_response', agentId, response });

                    // Generate TTS
                    if (ttsEnabled) {
                        try {
                            broadcast({ type: 'agent_status', agentId, status: 'speaking' });
                            const audioUrl = await generateTTS(response, agentId);
                            broadcast({ type: 'tts_ready', agentId, audioUrl });
                        } catch (ttsErr) {
                            console.error('TTS error:', ttsErr.message);
                            broadcast({ type: 'tts_error', agentId, error: ttsErr.message });
                        }
                    }

                    broadcast({ type: 'agent_status', agentId, status: 'idle' });
                });
            } catch (err) {
                broadcast({ type: 'agent_response', agentId, response: `Error: ${err.message}` });
                broadcast({ type: 'agent_status', agentId, status: 'idle' });
            }
        }

        // ─── Meeting Mode ───
        if (msg.type === 'toggle_meeting') {
            meetingMode = !meetingMode;
            broadcast({ type: 'meeting_mode', active: meetingMode });
            if (meetingMode) {
                try { execSync('openclaw cron disable --all 2>/dev/null || true'); } catch (e) { }
                try { execSync('pkill -f workspace_watcher.sh 2>/dev/null || true'); } catch (e) { console.log('pkill failed/none running'); }
                console.log('🔴 Meeting Mode ON (Watcher Stopped)');
            } else {
                try { execSync('openclaw cron enable --all 2>/dev/null || true'); } catch (e) { }
                try { exec('pgrep -f workspace_watcher.sh || (cd /home/waheed/.openclaw/workspace && nohup ./workspace_watcher.sh > watcher.log 2>&1 &)'); } catch (e) { console.error('Failed to restart watcher:', e); }
                console.log('🟢 Meeting Mode OFF (Watcher Resumed)');
            }
        }

        if (msg.type === 'toggle_tts') {
            ttsEnabled = !ttsEnabled;
            broadcast({ type: 'tts_toggle', enabled: ttsEnabled });
            console.log(`🔊 TTS ${ttsEnabled ? 'ON' : 'OFF'}`);
        }

        // ─── Script Commands ───
        if (msg.type === 'save_script') {
            const name = msg.name || `session_${Date.now()}`;
            saveScript(name, liveLog);
            broadcast({ type: 'script_saved', name, turns: liveLog.length });
        }

        if (msg.type === 'load_script') {
            const data = loadScript(msg.name);
            if (data) {
                currentScript = data;
                scriptIndex = 0;
                broadcast({ type: 'script_loaded', name: msg.name, totalTurns: data.length });
                console.log(`🎬 Script loaded: ${msg.name} (${data.length} turns)`);
            } else {
                ws.send(JSON.stringify({ type: 'error', message: `Script '${msg.name}' not found. Use 📂 to see available scripts.` }));
            }
        }

        if (msg.type === 'script_next') {
            if (!currentScript || scriptIndex >= currentScript.length) {
                broadcast({ type: 'script_done' });
                return;
            }
            const turn = currentScript[scriptIndex];
            scriptIndex++;

            // Step 1: Show + speak user message
            broadcast({ type: 'script_user', agentId: turn.agentId, message: turn.userMessage, userAudioUrl: turn.userAudioUrl || null });

            // Step 2: Wait for user voice to finish (estimate ~100ms per word + 2s buffer)
            const wordCount = turn.userMessage.split(/\s+/).length;
            const userSpeechMs = Math.max(2000, wordCount * 400 + 1500);

            setTimeout(async () => {
                // Step 3: Show thinking
                broadcast({ type: 'agent_status', agentId: turn.agentId, status: 'thinking' });

                setTimeout(async () => {
                    // Step 4: Show + speak agent response
                    broadcast({ type: 'agent_response', agentId: turn.agentId, response: turn.agentResponse });

                    if (ttsEnabled) {
                        try {
                            broadcast({ type: 'agent_status', agentId: turn.agentId, status: 'speaking' });
                            const audioUrl = await generateTTS(turn.agentResponse, turn.agentId);
                            broadcast({ type: 'tts_ready', agentId: turn.agentId, audioUrl });
                        } catch (e) {
                            broadcast({ type: 'tts_error', agentId: turn.agentId, error: e.message });
                        }
                    }
                    broadcast({ type: 'agent_status', agentId: turn.agentId, status: 'idle' });
                    broadcast({ type: 'script_progress', current: scriptIndex, total: currentScript.length });
                }, 1500); // 1.5s "thinking" animation
            }, userSpeechMs);
        }

        if (msg.type === 'script_reset') {
            scriptIndex = 0;
            broadcast({ type: 'script_reset' });
        }

        if (msg.type === 'list_scripts') {
            const files = fs.readdirSync(SCRIPTS_DIR)
                .filter(f => f.endsWith('.json'))
                .map(f => f.replace('.json', ''));
            ws.send(JSON.stringify({ type: 'scripts_list', scripts: files }));
        }
    });

    ws.on('close', () => console.log('🖥️  Client disconnected'));
});

server.listen(PORT, () => {
    console.log(`\n🏢 Mission Control running at http://localhost:${PORT}`);
    console.log(`🔊 TTS: ${ttsEnabled ? 'ON' : 'OFF'} (ElevenLabs turbo v2.5)`);
    console.log(`📂 Scripts: ${SCRIPTS_DIR}`);
    console.log('Agents:', Object.keys(AGENTS).join(', ') + '\n');
});
