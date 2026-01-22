from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.staticfiles import StaticFiles
from fastapi.responses import HTMLResponse, FileResponse
from fastapi.middleware.cors import CORSMiddleware
from openai import OpenAI
from pydub import AudioSegment
from dotenv import load_dotenv
import os
import io
import tempfile
import base64

load_dotenv()

app = FastAPI(title="Voice Recorder & AI Assistant")

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static files
app.mount("/static", StaticFiles(directory="static"), name="static")

# Initialize OpenAI client
client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))


@app.get("/", response_class=HTMLResponse)
async def root():
    return FileResponse("static/index.html")


@app.post("/process-audio")
async def process_audio(audio: UploadFile = File(...)):
    """
    Process uploaded audio:
    1. Transcribe using Whisper
    2. Summarize in Arabic using GPT-4o-mini
    3. Generate English response using GPT-4o-mini
    """
    try:
        # Read the uploaded audio file content
        audio_content = await audio.read()
        
        # Save to temporary file with the original extension (usually .webm)
        # OpenAI Whisper supports webm directly
        suffix = os.path.splitext(audio.filename)[1] if audio.filename else ".webm"
        if not suffix: suffix = ".webm"
        
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp_file:
            tmp_file.write(audio_content)
            tmp_file_path = tmp_file.name
        
        try:
            # Transcribe directly with Whisper
            with open(tmp_file_path, "rb") as audio_file:
                transcription = client.audio.transcriptions.create(
                    model="whisper-1",
                    file=audio_file,
                    response_format="text"
                )
        finally:
            # Clean up temp file
            if os.path.exists(tmp_file_path):
                try:
                    os.unlink(tmp_file_path)
                except:
                    pass
        
        if not transcription or transcription.strip() == "":
            return {
                "success": False,
                "error": "لم يتم التعرف على أي كلام في التسجيل",
                "transcription": ""
            }
        
        # Immediate translation to Arabic (Optimized for speed)
        # We use GPT-4o-mini as it's the fastest and most accurate way to get Arabic 
        # from original English meetings without a separate slow process.
        translation_response = client.chat.completions.create(
            model="gpt-4o-mini",
            messages=[
                {"role": "system", "content": "Translate the following transcript to fluent, professional Arabic. Return ONLY the translated text."},
                {"role": "user", "content": transcription}
            ],
            temperature=0.3,
            max_tokens=2000
        )
        arabic_text = translation_response.choices[0].message.content
        
        return {
            "success": True,
            "transcription": arabic_text
        }
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    return {"status": "healthy", "message": "Service is running"}


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)

