from flask import Flask, request, jsonify
import speech_recognition as sr

app = Flask(__name__)

@app.route('/verify_voice', methods=['POST'])
def verify_voice():
    data = request.get_json()
    email = data.get('email')

    # 🔹 Voice capture
    recognizer = sr.Recognizer()
    with sr.Microphone() as source:
        print(f"🎤 {email}: Speak your password...")
        recognizer.adjust_for_ambient_noise(source)
        audio = recognizer.listen(source)

    try:
        text = recognizer.recognize_google(audio)
        print(f"✅ Captured voice password: {text}")

        # 🔹 For demo, always return verified
        # In real: compare with stored voice sample
        return jsonify({"status": "verified"})
    except:
        return jsonify({"status": "failed"})

if __name__ == "__main__":
    app.run(debug=True)
