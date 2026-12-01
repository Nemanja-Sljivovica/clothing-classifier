"""Fixed-weight inference for the clothing classifier."""

from hashlib import sha256
import json
from pathlib import Path

from ai_edge_litert.interpreter import Interpreter
import numpy as np
import onnxruntime as ort
from PIL import Image
import simplejpeg

HERE = Path(__file__).resolve().parent


def resize_for_cnn(rgb, size):
    values = np.asarray(rgb, dtype=np.float32)

    def coordinates(length):
        positions = (np.arange(size, dtype=np.float32) + .5) * np.float32(length / size) - .5
        low = np.floor(positions).astype(np.intp)
        return low.clip(0, length - 1), (low + 1).clip(0, length - 1), positions - low.astype(np.float32)

    y0, y1, weight_y = coordinates(values.shape[0])
    x0, x1, weight_x = coordinates(values.shape[1])
    top_left = values[y0[:, None], x0]
    bottom_left = values[y1[:, None], x0]
    horizontal = weight_x[None, :, None]
    top = top_left + (values[y0[:, None], x1] - top_left) * horizontal
    bottom = bottom_left + (values[y1[:, None], x1] - bottom_left) * horizontal
    return (top + (bottom - top) * weight_y[:, None, None])[None]


class LiteModel:
    def __init__(self, **options):
        self.engine = Interpreter(num_threads=4, **options)
        self.engine.allocate_tensors()
        self.input, = self.engine.get_input_details()
        output, = self.engine.get_output_details()
        self.output_index = output["index"]

    def predict(self, values):
        self.engine.set_tensor(self.input["index"], values)
        self.engine.invoke()
        return self.engine.get_tensor(self.output_index)[0]


class PhotoClassifier:
    def __init__(self):
        specification = json.loads((HERE / "model.json").read_text(encoding="utf-8"))
        self.labels = specification["classes"]
        self.cnn_fraction = specification["cnn_fraction"]
        weights = HERE / "weights"
        cnn = b"".join((weights / part).read_bytes() for part in specification["cnn"]["parts"])
        if sha256(cnn).hexdigest() != specification["cnn"]["sha256"]:
            raise ValueError("The bundled CNN files failed their checksum.")
        self.cnn = LiteModel(model_content=cnn)
        self.cnn_size = int(self.cnn.input["shape"][1])
        self.heads = LiteModel(model_path=str(weights / specification["heads"]))
        settings = ort.SessionOptions()
        settings.intra_op_num_threads = 4
        settings.inter_op_num_threads = 1
        settings.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.encoder = ort.InferenceSession(
            str(weights / specification["encoder"]),
            sess_options=settings,
            providers=["CPUExecutionProvider"],
        )
        image_input, = self.encoder.get_inputs()
        self.encoder_input = image_input.name
        self.encoder_size = int(image_input.shape[-1])

    def predict(self, image, *, original_bytes=None):
        image = image.convert("RGB")
        enc_pixels = image.resize((self.encoder_size, self.encoder_size), Image.Resampling.BICUBIC)
        enc_pixels = 2 * (np.asarray(enc_pixels, dtype=np.float32) / 255.0) - 1
        enc_pixels = np.ascontiguousarray(enc_pixels.transpose(2, 0, 1)[None])
        embedding, = self.encoder.run(["image_embeds"], {self.encoder_input: enc_pixels})
        vision_scores = self.heads.predict(embedding.astype(np.float32, copy=False))

        rgb = image
        if original_bytes is not None and original_bytes.startswith(b"\xff\xd8"):
            try:
                rgb = simplejpeg.decode_jpeg(original_bytes, colorspace="RGB", fastdct=True)
            except ValueError:
                # Pillow already decoded a valid upload, including uncommon JPEG color spaces.
                pass
        cnn_scores = self.cnn.predict(resize_for_cnn(rgb, self.cnn_size))
        scores = (1 - self.cnn_fraction) * vision_scores + self.cnn_fraction * cnn_scores
        return {label: float(score) for label, score in zip(self.labels, scores, strict=True)}
