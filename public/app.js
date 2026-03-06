/* ═══════════════════════════════════════════════════════════
   Mission Control — Frontend Application Logic
   ═══════════════════════════════════════════════════════════ */

// ─── State ───
let ws = null;
let agents = {};
let selectedAgent = 'operationer';
let ttsEnabled = true;
let isRecording = false;
let recognition = null;
let meetingMode = false;
let currentTheme = 'pro';
let mediaRecorder = null;
let audioChunks = [];
let micStream = null;

// Screen Recording state
let screenRecorder = null;
let screenChunks = [];

// ─── Audio Queue (sequential playback) ───
const audioQueue = [];
let audioPlaying = false;

function queueAudio(url, onEnd) {
    audioQueue.push({ url, onEnd });
    if (!audioPlaying) playNextAudio();
}

function playNextAudio() {
    if (audioQueue.length === 0) { audioPlaying = false; return; }
    audioPlaying = true;
    const { url, onEnd } = audioQueue.shift();
    const player = document.getElementById('audioPlayer');
    player.src = url;
    player.onended = () => {
        if (onEnd) onEnd();
        playNextAudio();
    };
    player.onerror = () => {
        console.warn('Audio playback error for:', url);
        if (onEnd) onEnd();
        playNextAudio();
    };
    player.play().catch(err => {
        console.warn('Audio play failed:', err);
        if (onEnd) onEnd();
        playNextAudio();
    });
}

// ─── Agent display config ───
const agentMeta = {
    operationer: { emoji: '🤖', displayName: 'Memo', avatarFile: 'operationer.png' },
    accountant: { emoji: '👾', displayName: 'Accountant', avatarFile: 'accountant.png' },
    designer: { emoji: '👽', displayName: 'Designer', avatarFile: 'designer.png' },
    marketer: { emoji: '👻', displayName: 'Marketer', avatarFile: 'marketer.png' }, // Renamed from Aria to Marketer
    coder: { emoji: '🦾', displayName: 'Coder', avatarFile: 'coder.png' },
    researcher: { emoji: '👁️', displayName: 'Researcher', avatarFile: 'researcher.png' },
    writer: { emoji: '🎭', displayName: 'Writer', avatarFile: 'writer.png' },
    planner: { emoji: '🧠', displayName: 'Planner', avatarFile: 'planner.png' }
};

// ─── WebSocket Connection ───
function connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}`);

    ws.onopen = () => {
        updateConnectionStatus(true);
        console.log('🟢 Connected to Mission Control server');
    };

    ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        handleMessage(msg);
    };

    ws.onclose = () => {
        updateConnectionStatus(false);
        console.log('🔴 Disconnected — reconnecting in 3s...');
        setTimeout(connect, 3000);
    };

    ws.onerror = () => {
        updateConnectionStatus(false);
    };
}

function handleMessage(msg) {
    switch (msg.type) {
        case 'init':
            agents = msg.agents;
            meetingMode = msg.meetingMode;
            renderAgents();
            updateMeetingUI();
            break;

        case 'agent_status':
            updateAgentStatus(msg.agentId, msg.status);
            break;

        case 'user_message':
            break;

        case 'agent_response':
            removeThinkingIndicator(msg.agentId);
            addAgentMessage(msg.agentId, msg.response);
            updateAgentStatus(msg.agentId, 'idle');
            break;

        case 'meeting_mode':
            meetingMode = msg.active;
            updateMeetingUI();
            break;

        case 'tts_ready':
            if (msg.audioUrl) {
                const aid = msg.agentId;
                queueAudio(msg.audioUrl, () => {
                    if (aid !== 'user') updateAgentStatus(aid, 'idle');
                });
                if (aid !== 'user') updateAgentStatus(aid, 'speaking');
            }
            break;

        case 'tts_error':
            console.warn('TTS error for', msg.agentId, ':', msg.error);
            addSystemMessage('⚠️ Voice error: ' + msg.error);
            updateAgentStatus(msg.agentId, 'idle');
            break;

        case 'tts_toggle':
            ttsEnabled = msg.enabled;
            addSystemMessage(ttsEnabled ? '🔊 Voice mode ON' : '🔇 Voice mode OFF (text only)');
            break;

        case 'error':
            addSystemMessage(`⚠️ ${msg.message}`);
            break;

        // Script Mode
        case 'script_user':
            addUserMessage(msg.message);
            selectAgent(msg.agentId);
            if (msg.userAudioUrl) {
                queueAudio(msg.userAudioUrl);
            }
            break;

        case 'script_loaded':
            addSystemMessage(`🎬 Script "${msg.name}" loaded (${msg.totalTurns} turns). Press ▶ Next to play.`);
            break;

        case 'script_saved':
            addSystemMessage(`💾 Script saved as "${msg.name}" (${msg.turns} turns)`);
            break;

        case 'script_done':
            addSystemMessage('🎬 Script finished! All turns played.');
            break;

        case 'script_progress':
            console.log(`Script: ${msg.current}/${msg.total}`);
            break;

        case 'scripts_list':
            if (msg.scripts.length === 0) {
                addSystemMessage('📂 No saved scripts yet.');
            } else {
                addSystemMessage('📂 Scripts: ' + msg.scripts.join(', '));
            }
            break;
    }
}

// ─── Render Agents Panel ───
function renderAgents() {
    const grid = document.getElementById('agentsGrid');
    const order = ['operationer', 'accountant', 'designer', 'marketer', 'coder', 'researcher', 'writer', 'planner'];

    grid.innerHTML = order.filter(id => agents[id]).map(id => {
        const agent = agents[id];
        const meta = agentMeta[id] || {};
        const hasAvatar = meta.avatarFile;
        const isSelected = id === selectedAgent;

        return `
      <div class="agent-card ${isSelected ? 'selected' : ''}" id="agent-${id}" onclick="selectAgent('${id}')">
        <div class="agent-avatar-wrap">
          ${hasAvatar
                ? `<img src="avatars/${meta.avatarFile}" alt="${meta.displayName}" class="agent-avatar theme-pro-avatar">`
                : `<div class="agent-avatar theme-pro-avatar" style="background:${agent.color};display:flex;align-items:center;justify-content:center;font-size:20px;border-color:${agent.color}">${meta.emoji}</div>`
            }
          <img src="avatars/${id}_funny.png" class="agent-avatar theme-funny-avatar" style="display:none;border-color:${agent.color}" alt="${meta.displayName}">
          <div class="agent-status-indicator"></div>
        </div>
        <div class="agent-info">
          <div class="agent-name">${meta.displayName || agent.name}</div>
          <div class="agent-role">${agent.role}</div>
          <div class="agent-status-text">Ready</div>
        </div>
      </div>
    `;
    }).join('');
}

// ─── Agent Selection ───
function selectAgent(agentId) {
    selectedAgent = agentId;
    document.querySelectorAll('.agent-card').forEach(card => card.classList.remove('selected'));
    const card = document.getElementById(`agent-${agentId}`);
    if (card) card.classList.add('selected');

    const meta = agentMeta[agentId] || {};
    const agent = agents[agentId] || {};
    const nameEl = document.getElementById('chatTargetName');
    const roleEl = document.getElementById('chatTargetRole');

    // Remove existing avatars in header
    const oldPro = document.getElementById('chatTargetAvatarPro');
    const oldFunny = document.getElementById('chatTargetAvatarFunny');
    if (oldPro) oldPro.remove();
    if (oldFunny) oldFunny.remove();

    // Create dual avatars for header
    const headerTarget = document.querySelector('.chat-target');

    // Pro Avatar (Image or fallback letter/emoji)
    const proAvatar = document.createElement('div');
    proAvatar.id = 'chatTargetAvatarPro';
    proAvatar.className = 'theme-pro-avatar';
    if (meta.avatarFile) {
        proAvatar.innerHTML = `<img src="avatars/${meta.avatarFile}" alt="${meta.displayName}" class="chat-target-avatar">`;
    } else {
        proAvatar.innerHTML = `<div class="chat-target-avatar" style="background:${agent.color || '#555'};display:flex;align-items:center;justify-content:center;font-size:20px;">${meta.emoji || '🤖'}</div>`;
    }

    // Funny Avatar (Custom PNG)
    const funnyAvatar = document.createElement('img');
    funnyAvatar.id = 'chatTargetAvatarFunny';
    funnyAvatar.src = `avatars/${agentId}_funny.png`;
    funnyAvatar.className = 'theme-funny-avatar chat-target-avatar';
    funnyAvatar.style.display = 'none'; // Controlled by CSS
    funnyAvatar.style.width = '36px';
    funnyAvatar.style.height = '36px';
    funnyAvatar.style.borderRadius = '50%';
    funnyAvatar.style.border = '2px solid var(--accent-cyan)';
    funnyAvatar.alt = meta.displayName || agentId;

    // Insert before name
    headerTarget.insertBefore(funnyAvatar, headerTarget.firstChild);
    headerTarget.insertBefore(proAvatar, headerTarget.firstChild);

    nameEl.textContent = meta.displayName || agent.name || agentId;
    roleEl.textContent = agent.role || '';
}

// ─── Agent Status Updates ───
function updateAgentStatus(agentId, status) {
    const card = document.getElementById(`agent-${agentId}`);
    if (!card) return;
    card.classList.remove('thinking', 'speaking');
    const statusText = card.querySelector('.agent-status-text');

    // Also update header animation if this is the selected agent
    const headerFunnyAvatar = document.getElementById('chatTargetAvatarFunny');
    const isSelected = (agentId === selectedAgent);

    if (isSelected && headerFunnyAvatar) {
        headerFunnyAvatar.classList.remove('header-speaking', 'header-thinking');
    }

    switch (status) {
        case 'thinking':
            card.classList.add('thinking');
            if (statusText) statusText.textContent = 'Thinking...';
            addThinkingIndicator(agentId);
            if (isSelected && headerFunnyAvatar) headerFunnyAvatar.classList.add('header-thinking');
            break;
        case 'speaking':
            card.classList.add('speaking');
            if (statusText) statusText.textContent = 'Speaking...';
            if (isSelected && headerFunnyAvatar) headerFunnyAvatar.classList.add('header-speaking');
            break;
        case 'idle':
        default:
            if (statusText) statusText.textContent = 'Ready';
            break;
    }
}

// ─── Chat Messages ───
function addUserMessage(text) {
    const messagesEl = document.getElementById('chatMessages');
    const div = document.createElement('div');
    div.className = 'message user';
    div.innerHTML = `
    <div class="message-content">
      <div class="message-name">You</div>
      <div class="message-text">${escapeHtml(text)}</div>
    </div>
  `;
    messagesEl.appendChild(div);
    scrollToBottom();
}

function addAgentMessage(agentId, text) {
    const meta = agentMeta[agentId] || {};
    const agent = agents[agentId] || {};
    const messagesEl = document.getElementById('chatMessages');
    const div = document.createElement('div');
    div.className = 'message agent';

    const avatarHtml = `
      ${meta.avatarFile
            ? `<img src="avatars/${meta.avatarFile}" alt="${meta.displayName}" class="message-avatar theme-pro-avatar">`
            : `<div class="message-avatar theme-pro-avatar" style="background:${agent.color || '#555'};display:flex;align-items:center;justify-content:center;font-size:14px;width:32px;height:32px;border-radius:50%">${meta.emoji || '🤖'}</div>`
        }
      <img src="avatars/${agentId}_funny.png" class="message-avatar theme-funny-avatar" style="display:none;width:32px;height:32px;border-radius:50%;border:2px solid var(--border)" alt="${meta.displayName}">
    `;

    div.innerHTML = `
    ${avatarHtml}
    <div class="message-content">
      <div class="message-name" style="color:${agent.color || '#00d4ff'}">${meta.displayName || agent.name || agentId}</div>
      <div class="message-text">${formatAgentText(text)}</div>
    </div>
  `;
    messagesEl.appendChild(div);
    scrollToBottom();
}

function addThinkingIndicator(agentId) {
    const messagesEl = document.getElementById('chatMessages');
    const existing = document.getElementById(`thinking-${agentId}`);
    if (existing) return;

    const meta = agentMeta[agentId] || {};
    const agent = agents[agentId] || {};
    const div = document.createElement('div');
    div.className = 'message agent';
    div.id = `thinking-${agentId}`;

    const avatarHtml = `
      ${meta.avatarFile
            ? `<img src="avatars/${meta.avatarFile}" alt="${meta.displayName}" class="message-avatar theme-pro-avatar">`
            : `<div class="message-avatar theme-pro-avatar" style="background:${agent.color || '#555'};display:flex;align-items:center;justify-content:center;font-size:14px;width:32px;height:32px;border-radius:50%">${meta.emoji || '🤖'}</div>`
        }
      <img src="avatars/${agentId}_funny.png" class="message-avatar theme-funny-avatar" style="display:none;width:32px;height:32px;border-radius:50%;border:2px solid var(--border)" alt="${meta.displayName}">
    `;

    div.innerHTML = `
    ${avatarHtml}
    <div class="message-content">
      <div class="message-name" style="color:${agent.color || '#00d4ff'}">${meta.displayName || agentId}</div>
      <div class="thinking-indicator">
        <span></span><span></span><span></span>
      </div>
    </div>
  `;
    messagesEl.appendChild(div);
    scrollToBottom();
}

function removeThinkingIndicator(agentId) {
    const el = document.getElementById(`thinking-${agentId}`);
    if (el) el.remove();
}

function addSystemMessage(text) {
    const messagesEl = document.getElementById('chatMessages');
    const div = document.createElement('div');
    div.className = 'system-message';
    div.innerHTML = `<span>${text}</span>`;
    messagesEl.appendChild(div);
    scrollToBottom();
}

function clearChat() {
    const messagesEl = document.getElementById('chatMessages');
    messagesEl.innerHTML = '<div class="system-message"><span>💬 Chat cleared.</span></div>';
}

// ─── Send Message ───
function sendTextMessage() {
    const input = document.getElementById('textInput');
    const text = input.value.trim();
    if (!text) return;
    sendMessage(text);
    input.value = '';
    input.focus();
}

function sendMessage(text, userAudioUrl) {
    if (!ws || ws.readyState !== 1) {
        addSystemMessage('⚠️ Not connected to server');
        return;
    }
    addUserMessage(text);
    ws.send(JSON.stringify({
        type: 'chat',
        agentId: selectedAgent,
        message: text,
        userAudioUrl: userAudioUrl || null
    }));
}

// ─── Speech-to-Text & Voice Capture ───
async function initMicStream() {
    if (micStream) return micStream;
    try {
        micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        return micStream;
    } catch (err) {
        console.error('Mic access denied:', err);
        addSystemMessage('⚠️ Microphone access denied. Please allow mic in Chrome Settings.');
        return null;
    }
}

function startAudioCapture() {
    if (!micStream) return;
    audioChunks = [];
    try {
        mediaRecorder = new MediaRecorder(micStream, { mimeType: 'audio/webm;codecs=opus' });
        mediaRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) audioChunks.push(e.data);
        };
        mediaRecorder.start();
    } catch (err) {
        console.error('MediaRecorder error:', err);
    }
}

function stopAudioCapture(transcript) {
    if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        sendMessage(transcript, null);
        return;
    }
    mediaRecorder.onstop = async () => {
        const blob = new Blob(audioChunks, { type: 'audio/webm' });
        audioChunks = [];
        if (blob.size < 100) {
            sendMessage(transcript, null);
            return;
        }
        try {
            const formData = new FormData();
            formData.append('audio', blob, `user_${Date.now()}.webm`);
            const resp = await fetch('/upload-audio', { method: 'POST', body: formData });
            const data = await resp.json();
            sendMessage(transcript, data.url);
        } catch (err) {
            console.error('Audio upload failed:', err);
            sendMessage(transcript, null);
        }
    };
    mediaRecorder.stop();
}

function initSpeechRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
        console.warn('Speech Recognition not available in this browser');
        return;
    }

    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'ar-SA';

    recognition.onresult = (event) => {
        let transcript = '';
        let isFinal = false;
        for (let i = event.resultIndex; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
            if (event.results[i].isFinal) isFinal = true;
        }

        document.getElementById('textInput').value = transcript;

        if (isFinal) {
            stopAudioCapture(transcript);
            document.getElementById('textInput').value = '';
        }
    };

    recognition.onend = () => {
        if (isRecording) {
            try { recognition.start(); } catch (e) { }
            startAudioCapture();
        } else {
            updateMicUI(false);
        }
    };

    recognition.onerror = (event) => {
        console.error('Speech recognition error:', event.error);
        if (event.error === 'not-allowed') {
            isRecording = false;
            updateMicUI(false);
            addSystemMessage('⚠️ Mic access denied. Click the lock icon → Allow Microphone.');
        }
    };
}

async function toggleMic() {
    if (!recognition) {
        initSpeechRecognition();
        if (!recognition) {
            addSystemMessage('⚠️ Speech recognition not supported. Use Chrome.');
            return;
        }
    }

    if (isRecording) {
        isRecording = false;
        recognition.stop();
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            mediaRecorder.stop();
        }
        updateMicUI(false);
    } else {
        try {
            const stream = await initMicStream();
            if (!stream) return;
            isRecording = true;
            updateMicUI(true);
            try { recognition.start(); } catch (e) { console.warn('Recognition start:', e); }
            startAudioCapture();
        } catch (err) {
            console.warn('Mic access failed:', err);
            isRecording = false;
            updateMicUI(false);
        }
    }
}

function updateMicUI(active) {
    const btn = document.getElementById('micBtn');
    if (active) {
        btn.classList.add('recording');
    } else {
        btn.classList.remove('recording');
    }
}

// ─── Meeting Mode ───
function toggleMeeting() {
    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'toggle_meeting' }));
    }
}

// ─── Theme Toggle ───
function toggleTheme() {
    const isFunny = document.body.classList.toggle('theme-funny');
    currentTheme = isFunny ? 'funny' : 'pro';
    const label = document.getElementById('themeLabel');
    if (label) {
        label.textContent = isFunny ? '🎭 FUNNY' : '👔 PRO';
    }
    addSystemMessage(`🎨 Switched to ${isFunny ? 'Funny Emoji' : 'Professional Avatar'} Theme`);
}

function updateMeetingUI() {
    const toggle = document.getElementById('meetingToggle');
    if (meetingMode) {
        toggle.classList.add('active');
        addSystemMessage('🔴 Meeting Mode ON — Cron jobs paused. Agents are focused on you.');
    } else {
        toggle.classList.remove('active');
    }
}

// ─── TTS Toggle ───
function toggleTTS() {
    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'toggle_tts' }));
    }
}

// ─── Script Mode Controls ───
function scriptNext() {
    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'script_next' }));
    }
}

function scriptSave() {
    const name = prompt('Script name:', 'session_' + new Date().toISOString().slice(0, 10));
    if (name && ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'save_script', name }));
    }
}

function scriptLoad() {
    // First list available scripts, then ask user to pick one
    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'list_scripts' }));
        // Small delay to let the list arrive, then prompt
        setTimeout(() => {
            const name = prompt('Script name to load (see list above):');
            if (name && ws && ws.readyState === 1) {
                ws.send(JSON.stringify({ type: 'load_script', name }));
            }
        }, 500);
    }
}

// ─── Connection Status ───
function updateConnectionStatus(connected) {
    const el = document.getElementById('connectionStatus');
    const dot = el.querySelector('.status-dot');
    if (connected) {
        dot.classList.add('connected');
        el.lastChild.textContent = ' CONNECTED';
    } else {
        dot.classList.remove('connected');
        el.lastChild.textContent = ' RECONNECTING...';
    }
}

// ─── Utilities ───
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatAgentText(text) {
    let formatted = escapeHtml(text);
    formatted = formatted.replace(/`([^`]+)`/g, '<code>$1</code>');
    return formatted;
}

function scrollToBottom() {
    const el = document.getElementById('chatMessages');
    requestAnimationFrame(() => {
        el.scrollTop = el.scrollHeight;
    });
}

// ─── Screen Session Recording ───
async function toggleScreenRecording() {
    const btn = document.getElementById('recordToggle');
    const label = document.getElementById('recordLabel');

    if (screenRecorder && screenRecorder.state !== 'inactive') {
        // Stop recording
        screenRecorder.stop();
        btn.classList.remove('active');
        label.textContent = 'RECORD ⏺';
        addSystemMessage('⏹️ Recording stopped. Video file is downloading...');
        return;
    }

    try {
        // Request screen and audio
        const stream = await navigator.mediaDevices.getDisplayMedia({
            video: {
                displaySurface: 'browser',
            },
            audio: true
        });

        screenChunks = [];
        screenRecorder = new MediaRecorder(stream, { mimeType: 'video/webm' });

        screenRecorder.ondataavailable = (e) => {
            if (e.data.size > 0) screenChunks.push(e.data);
        };

        screenRecorder.onstop = () => {
            // Stop all tracks to remove the browser sharing indicator
            stream.getTracks().forEach(track => track.stop());

            const blob = new Blob(screenChunks, { type: 'video/webm' });
            const url = URL.createObjectURL(blob);

            // Trigger download
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            a.download = `mission_control_session_${new Date().toISOString().replace(/[:.]/g, '-')}.webm`;
            document.body.appendChild(a);
            a.click();
            setTimeout(() => {
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }, 100);

            btn.classList.remove('active');
            label.textContent = 'RECORD ⏺';
        };

        // Listen for user stopping via Chrome UI
        stream.getVideoTracks()[0].onended = () => {
            if (screenRecorder.state !== 'inactive') {
                screenRecorder.stop();
            }
        };

        screenRecorder.start();
        btn.classList.add('active');
        label.textContent = 'RECORDING 🔴';
        addSystemMessage('⏺️ Recording started. Everything on screen and audio is being captured.');

    } catch (err) {
        console.error('Screen recording failed:', err);
        addSystemMessage('⚠️ Screen recording canceled or failed: ' + err.message);
        btn.classList.remove('active');
        label.textContent = 'RECORD ⏺';
    }
}

// ─── Initialize ───
window.addEventListener('load', () => {
    connect();
    initSpeechRecognition();
    document.getElementById('textInput').focus();
});
