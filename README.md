# Clothing Classifier

An offline web app that classifies clothing in six categories. Upload a photo to see all category scores, or draw a box to classify a single garment.

**Measured accuracy: 96.21%**

![Clothing Classifier showing scores for a full photo, a tank top, and shorts](demo.png)

*Classify the whole photo or draw boxes around individual garments to score them separately.*

## Run on Windows

Clone the repository or extract its ZIP. Double-click **Run Clothing Classifier.cmd** on 64-bit Windows. The first launch unpacks the bundled runtime and opens [127.0.0.1:8766](http://127.0.0.1:8766/) in your browser.

The app loads fixed model weights and runs predictions entirely on your computer. The bundled launcher works offline after cloning. Keep the terminal open while using the web app. Press **Ctrl+C** to stop it.

If you prefer to use an existing Python 3.13 environment, install `requirements.txt` once and run:

```powershell
python .\clothing_web\serve.py
```

## Run on Linux or macOS

Install Python 3.13 for your system. The pinned packages provide builds for Linux on x86-64 or ARM64 with glibc 2.28 or newer, and for Apple Silicon Macs running macOS 14 or newer. Use an ARM64 build of Python on Apple Silicon.

Open a terminal in the cloned repository or extracted ZIP folder. In VS Code, open that folder and select **Terminal → New Terminal** to run the same commands.

```bash
python3.13 -m venv .venv
./.venv/bin/python -m pip install -r requirements.txt
./.venv/bin/python clothing_web/serve.py
```

The first setup downloads the Python packages. After setup, run the last command to start the app offline using the included model weights.

If the browser does not open automatically, visit [127.0.0.1:8766](http://127.0.0.1:8766/). Keep the terminal open while using the app. Press **Ctrl+C** to stop it.

The model uses ONNX Runtime and LiteRT for CPU inference.

## License

The original application code is licensed under the [MIT License](LICENSE). See [third-party notices](third-party/NOTICE.md) for the bundled components and their license information.
