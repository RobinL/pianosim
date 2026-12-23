"""Short-time auditory features. No models or downloads required for the filterbank."""
import numpy as np
from scipy import signal, fft

from compare import db

FS = 16000
# Even spacing on the ERB-rate scale. Use the positive-frequency component
# of a four-pole gammatone approximation and retain its envelope.
CENTERS = (np.geomspace(1+.00437*50, 1+.00437*6800, 28)-1)/.00437


def resample(x):
    return signal.resample_poly(x, 160, 441, axis=0).astype('f')


def auditory(stereo16):
    """200 Hz auditory envelopes. Pool ear power after filtering to avoid cancellation."""
    n = len(stereo16)//80
    bank = np.empty((n, len(CENTERS)), 'f')
    for i, freq in enumerate(CENTERS):
        bandwidth = 1.019*24.7*(1+.00437*freq)
        r = np.exp(-2*np.pi*bandwidth/FS)
        pole = r*np.exp(2j*np.pi*freq/FS)
        # Two second-order sections avoid the ill-conditioned fourth-order form.
        sections = np.array([[(1-r)**2, 0, 0, 1, -2*pole, pole*pole]]*2, 'D')
        z = signal.sosfilt(sections, stereo16[:n*80], axis=0)
        bank[:, i] = np.sqrt(4*np.mean(abs(z.reshape(n, 80, 2))**2, axis=(1, 2)))
    # Compressive excitation and brief persistence (50 ms forward masking
    # approximation, no absolute SPL calibration).
    excitation = bank**.3
    a = np.exp(-.005/.05)
    mask = signal.lfilter([1-a], [1, -a], excitation, axis=0)
    pattern = np.maximum(excitation, .65*mask)
    # Normalised amplitude fluctuations within each auditory band. The
    # 25-80 Hz band is a roughness proxy, including some attack transients.
    def rms(z):
        return np.sqrt(signal.lfilter([.05], [1, -.95], z*z, axis=0))
    mod = signal.sosfilt(signal.butter(3, [25, 80], fs=200, btype='band', output='sos'), bank, axis=0)
    rough = np.linalg.norm(rms(mod), axis=1)/np.maximum(np.linalg.norm(rms(bank), axis=1), 1e-9)
    return pattern, rough, bank


def modulation(bank):
    """Fractional modulation-band amplitudes in overlapping 2 s frames."""
    windows = np.lib.stride_tricks.sliding_window_view(bank, 400, axis=0)[::100]
    w = np.hanning(400).astype('f')
    centered = windows-np.average(windows, axis=-1, weights=w)[..., None]
    power = (abs(fft.rfft(centered*w))**2).sum(axis=1)
    base = np.maximum((np.sum(windows*w, axis=2)**2).sum(axis=1), 1e-12)
    # 0.5 Hz bins, with the DC term excluded.
    return db(np.add.reduceat(power, [1, 6, 20, 50, 160], axis=1)[:, :-1]/base[:, None])


def load_yamnet(path):
    """Optional local ONNX model, never loaded by the instrument."""
    import onnxruntime as ort
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.log_severity_level = 3
    return ort.InferenceSession(str(path), sess_options=options, providers=['CPUExecutionProvider'])


def embedding(stereo16, session):
    # Frame-aligned cosine distance, avoiding silent padding in the last frame.
    wave = stereo16.mean(1)
    z, = session.run(['output_1'], {'waveform': wave})
    norm = np.linalg.norm(z, axis=1, keepdims=True)
    return z/np.maximum(norm, 1e-9)
