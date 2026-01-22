// DOM Elements
const recordBtn = document.getElementById('recordBtn');
const stopBtn = document.getElementById('stopBtn');
const timer = document.getElementById('timer');
const visualizer = document.getElementById('visualizer');
const recordingIndicator = document.getElementById('recordingIndicator');
const processingSection = document.getElementById('processingSection');
const resultsSection = document.getElementById('resultsSection');
const errorSection = document.getElementById('errorSection');
const transcriptionContent = document.getElementById('transcriptionContent');
const errorMessage = document.getElementById('errorMessage');
const retryBtn = document.getElementById('retryBtn');

// Audio recording variables
let mediaRecorder = null;
let audioChunks = [];
let audioStream = null;
let timerInterval = null;
let seconds = 0;
let audioContext = null;
let analyser = null;
let canvasContext = visualizer.getContext('2d');
let animationId = null;

// Initialize
document.addEventListener('DOMContentLoaded', () => {
    initVisualizer();
});

// Initialize visualizer
function initVisualizer() {
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    drawIdleVisualizer();
}

function resizeCanvas() {
    visualizer.width = visualizer.offsetWidth * window.devicePixelRatio;
    visualizer.height = visualizer.offsetHeight * window.devicePixelRatio;
    canvasContext.scale(window.devicePixelRatio, window.devicePixelRatio);
}

// Draw idle state visualizer
function drawIdleVisualizer() {
    const width = visualizer.offsetWidth;
    const height = visualizer.offsetHeight;

    canvasContext.clearRect(0, 0, width, height);

    // Draw a subtle wave pattern
    canvasContext.beginPath();
    canvasContext.strokeStyle = 'rgba(99, 102, 241, 0.3)';
    canvasContext.lineWidth = 2;

    const time = Date.now() / 1000;
    for (let x = 0; x < width; x++) {
        const y = height / 2 + Math.sin(x * 0.02 + time) * 10 + Math.sin(x * 0.01 + time * 0.5) * 5;
        if (x === 0) {
            canvasContext.moveTo(x, y);
        } else {
            canvasContext.lineTo(x, y);
        }
    }
    canvasContext.stroke();

    if (!mediaRecorder || mediaRecorder.state !== 'recording') {
        animationId = requestAnimationFrame(drawIdleVisualizer);
    }
}

// Draw active recording visualizer
function drawActiveVisualizer() {
    if (!analyser) return;

    const width = visualizer.offsetWidth;
    const height = visualizer.offsetHeight;
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    analyser.getByteFrequencyData(dataArray);

    canvasContext.clearRect(0, 0, width, height);

    const centerX = width / 2;
    const centerY = height / 2;
    const barWidth = (width / bufferLength) * 2;

    // Draw centered bars
    for (let i = 0; i < bufferLength; i++) {
        const barHeight = (dataArray[i] / 255) * height * 0.9;
        const x = (i * barWidth);

        // Dynamic color based on frequency
        const hue = 240 + (i / bufferLength) * 60; // Blue to purple
        canvasContext.fillStyle = `hsla(${hue}, 80%, 60%, 0.8)`;

        // Rounded bars
        const yPos = (height - barHeight) / 2;
        drawRoundedRect(canvasContext, x, yPos, barWidth - 1, barHeight, 4);
    }

    if (mediaRecorder && mediaRecorder.state === 'recording') {
        animationId = requestAnimationFrame(drawActiveVisualizer);
    }
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    ctx.fill();
}

// Start recording
recordBtn.addEventListener('click', async () => {
    // Clear previous results immediately
    clearResults();

    // Switch UI state before requesting permissions for better UX
    recordBtn.disabled = true;
    recordBtn.classList.add('loading');

    const audioSource = document.querySelector('input[name="audioSource"]:checked').value;

    try {
        if (audioSource === 'system') {
            // Request screen share with audio
            // Note: On Windows/Chrome, user MUST check "Share system audio" checkbox in the popup
            try {
                audioStream = await navigator.mediaDevices.getDisplayMedia({
                    video: {
                        displaySurface: "monitor", // Suggest monitor for easier system audio
                        width: 1, height: 1 // Tiny video since we don't need it
                    },
                    audio: {
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false,
                        suppressLocalAudioPlayback: false
                    }
                });
            } catch (err) {
                if (err.name === 'NotAllowedError') throw err;
                // Fallback attempt with simpler constraints
                audioStream = await navigator.mediaDevices.getDisplayMedia({
                    video: true,
                    audio: true
                });
            }

            // Get only audio track
            const audioTracks = audioStream.getAudioTracks();
            if (audioTracks.length === 0) {
                // If no audio track, user likely didn't check "Share system audio"
                audioStream.getTracks().forEach(track => track.stop());
                throw new Error('لم يتم تفعيل مشاركة صوت النظام. يرجى التأكد من تفعيل خيار "Share system audio" (مشاركة صوت النظام) عند اختيار الشاشة.');
            }

            // Stop video tracks immediately
            audioStream.getVideoTracks().forEach(track => track.stop());

            // Reconstruct stream with only audio
            audioStream = new MediaStream([audioTracks[0]]);
        } else {
            // Request microphone access
            audioStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });
        }

        // Setup audio context for visualization
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 512;

        const source = audioContext.createMediaStreamSource(audioStream);
        source.connect(analyser);

        // Setup media recorder - use standard mime type for best compatibility
        let options = { mimeType: 'audio/webm;codecs=opus' };
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options = { mimeType: 'audio/ogg;codecs=opus' };
        }
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options = { mimeType: 'audio/webm' };
        }
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options = {}; // Browser default
        }

        mediaRecorder = new MediaRecorder(audioStream, options);

        audioChunks = [];

        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };

        mediaRecorder.onstop = handleRecordingStop;

        // Start recording
        mediaRecorder.start(200);

        // Update UI
        updateUIForRecording(true);
        startTimer();

        // Start active visualizer
        cancelAnimationFrame(animationId);
        drawActiveVisualizer();

    } catch (error) {
        console.error('Error starting recording:', error);
        recordBtn.disabled = false;
        recordBtn.classList.remove('loading');
        showError(getErrorMessage(error));
    }
});

// Stop recording
stopBtn.addEventListener('click', () => {
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();

        // Stop all tracks
        if (audioStream) {
            audioStream.getTracks().forEach(track => track.stop());
        }

        // Close audio context
        if (audioContext) {
            audioContext.close();
        }

        // Update UI
        updateUIForRecording(false);
        stopTimer();
    }
});

// Handle recording stop
async function handleRecordingStop() {
    // Show processing section
    showProcessing();

    // Create blob from chunks
    const audioBlob = new Blob(audioChunks, { type: 'audio/webm' });

    // Send to backend for processing
    try {
        const formData = new FormData();
        formData.append('audio', audioBlob, 'recording.webm');

        updateProcessingStep(1);

        const response = await fetch('/process-audio', {
            method: 'POST',
            body: formData
        });

        if (!response.ok) {
            throw new Error(`Server error: ${response.status}`);
        }

        const result = await response.json();

        if (result.success) {
            updateProcessingStep(1);
            await delay(300);

            showResults(result);
        } else {
            throw new Error(result.error || 'فشل في معالجة الصوت');
        }

    } catch (error) {
        console.error('Error processing audio:', error);
        showError(getErrorMessage(error));
    }
}

// Update UI for recording state
function updateUIForRecording(isRecording) {
    if (isRecording) {
        recordBtn.disabled = true;
        recordBtn.classList.add('recording');
        recordBtn.querySelector('.btn-text').textContent = 'جارٍ التسجيل...';
        stopBtn.disabled = false;
        recordingIndicator.classList.add('active');
    } else {
        recordBtn.disabled = false;
        recordBtn.classList.remove('recording');
        recordBtn.querySelector('.btn-text').textContent = 'بدء التسجيل';
        stopBtn.disabled = true;
        recordingIndicator.classList.remove('active');

        // Restart idle visualizer
        cancelAnimationFrame(animationId);
        drawIdleVisualizer();
    }
}

// Timer functions
function startTimer() {
    seconds = 0;
    updateTimerDisplay();
    timerInterval = setInterval(() => {
        seconds++;
        updateTimerDisplay();
    }, 1000);
}

function stopTimer() {
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
}

function updateTimerDisplay() {
    const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
    const secs = (seconds % 60).toString().padStart(2, '0');
    timer.textContent = `${mins}:${secs}`;
}

// Show processing section
function showProcessing() {
    processingSection.classList.add('active');
    resultsSection.classList.remove('active');
    errorSection.classList.remove('active');

    // Reset processing steps
    document.querySelectorAll('.step').forEach(step => {
        step.classList.remove('active', 'completed');
    });
}

// Update processing step
function updateProcessingStep(stepNumber) {
    const steps = document.querySelectorAll('.step');
    steps.forEach((step, index) => {
        if (index + 1 < stepNumber) {
            step.classList.remove('active');
            step.classList.add('completed');
        } else if (index + 1 === stepNumber) {
            step.classList.add('active');
            step.classList.remove('completed');
        }
    });
}

// Show results
function showResults(result) {
    processingSection.classList.remove('active');
    resultsSection.style.display = 'block';
    resultsSection.classList.add('active');

    // Show and type transcription
    const transcriptionCard = document.getElementById('transcriptionCard');
    transcriptionCard.style.display = 'block';

    typeWriter(transcriptionContent, result.transcription, 10);
}

// Typewriter effect with callback
function typeWriter(element, text, speed, callback) {
    let i = 0;
    element.innerHTML = '';

    let currentText = '';

    function type() {
        if (i < text.length) {
            if (text.charAt(i) === '\n') {
                currentText += '<br>';
            } else {
                currentText += text.charAt(i);
            }
            element.innerHTML = currentText + '<span class="cursor">|</span>';
            i++;
            setTimeout(type, speed);
        } else {
            element.innerHTML = currentText;
            if (callback) callback();
        }
    }

    type();
}

// Show error
function showError(message) {
    processingSection.classList.remove('active');
    resultsSection.classList.remove('active');
    errorSection.classList.add('active');
    errorMessage.textContent = message;
}

// Clear results
function clearResults() {
    resultsSection.classList.remove('active');
    resultsSection.style.display = 'none';
    errorSection.classList.remove('active');
    processingSection.classList.remove('active');

    // Clear content immediately
    transcriptionContent.innerHTML = '';

    // Hide all cards
    const cards = document.querySelectorAll('.result-card');
    cards.forEach(card => card.style.display = 'none');

    // Reset timer display
    timer.textContent = '00:00';

    // Scroll to top
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Get user-friendly error message
function getErrorMessage(error) {
    if (error.name === 'NotAllowedError') {
        return 'لم يتم السماح بالوصول إلى الصوت. يرجى السماح بالإذن والمحاولة مرة أخرى.';
    }
    if (error.name === 'NotFoundError') {
        return 'لم يتم العثور على جهاز صوت. يرجى التأكد من توصيل الميكروفون.';
    }
    if (error.message.includes('Server error')) {
        return 'حدث خطأ في الخادم. يرجى المحاولة مرة أخرى.';
    }
    return error.message || 'حدث خطأ غير متوقع. يرجى المحاولة مرة أخرى.';
}

// Retry button
retryBtn.addEventListener('click', () => {
    errorSection.classList.remove('active');
});

// Utility function
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// Handle page visibility change to stop recording if user leaves
document.addEventListener('visibilitychange', () => {
    if (document.hidden && mediaRecorder && mediaRecorder.state === 'recording') {
        // Optional: Stop recording when page is hidden
        // stopBtn.click();
    }
});

