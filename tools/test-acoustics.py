"""Synthetic checks with known answers. No external recordings or model needed."""
import tempfile
import unittest
from pathlib import Path

import mido
import numpy as np

from acoustics import analyse, compare, fit_gain, release_bands, release_windows, ring_error
from auditory import auditory, CENTERS, modulation, resample
from compare import RATE
from partials import fit_stiffness, inspect_tone, Note, read_notes, spectrum

TIME = np.arange(3*RATE)/RATE
NOTE = Note(0, 69, 80, 3, 3)


def sine(freq):
    mono = np.sin(2*np.pi*freq*TIME)
    return np.stack([mono, -.65*mono], axis=-1).astype('f')


class Tests(unittest.TestCase):
    def test_stiffness_missing_line(self):
        n = np.arange(1, 9)
        f = 120*n*np.sqrt(1+.00075*n*n)
        f[5] = np.nan
        self.assertAlmostEqual(fit_stiffness(f), .00075)
        self.assertIsNone(fit_stiffness(f[:3]))

    def test_beating_and_decay(self):
        x = (sine(440)+.45*sine(441.6))*np.exp(-TIME[:, None]*.75)
        row, = inspect_tone(x, 0, 3, 440, 1)
        self.assertAlmostEqual(row['beat'], 1.6, delta=.03)
        self.assertAlmostEqual(row['modes'][0]['loss'], 20*.75/np.log(10), delta=.1)
        self.assertGreater(row['ripple'], 2)
        clean, = inspect_tone(sine(440)*np.exp(-TIME[:, None]), 0, 3, 440, 1)
        self.assertIsNone(clean['beat'])
        self.assertAlmostEqual(clean['early'], 20/np.log(10), delta=.1)

    def test_stereo_and_remainder(self):
        x = sine(440)+.2*sine(607)
        curves, _, audio = spectrum(x, [NOTE], (.2, 2.8))
        self.assertLess(curves[50, 5], -.9)
        self.assertAlmostEqual(curves[50, 6], 10*np.log10(.04/1.04), delta=.1)
        expected = .2*sine(607)[RATE//5:-RATE//5]
        self.assertLess(np.std(audio-expected), .012)
        _, _, original = spectrum(x, [], (.2, 2.8))
        np.testing.assert_allclose(original, x[RATE//5:-RATE//5], atol=1e-4)

    def test_modulation(self):
        x = sine(440)
        _, steady, bank = auditory(resample(x))
        self.assertLess(abs(CENTERS[bank[100].argmax()]-440), 50)
        modulated = x*(1+.6*np.sin(2*np.pi*40*TIME[:, None]))
        _, rough, am = auditory(resample(modulated))
        self.assertGreater(rough[100:].mean(), steady[100:].mean()+.1)
        self.assertGreater(modulation(am)[0, 3], modulation(bank)[0, 3]+20)

    def test_identical_signals(self):
        data = analyse(sine(440), [NOTE], [], None, None)
        result, _ = compare(data, data, [NOTE])
        self.assertLess(max(result['errors'].values()), 1e-6)
        np.testing.assert_allclose(fit_gain([result['bands']]), 0, atol=1e-6)

    def test_pitched_release(self):
        gaps = list(release_windows([Note(0, 69, 80, 1., 1.)], 300))
        self.assertEqual(gaps, [(100, 180, [69])])
        def decay(rate):
            return sine(440)*np.exp(-rate*np.maximum(TIME[:, None]-1, 0))
        ref = release_bands(decay(5), gaps)
        rumble = release_bands(.5*decay(5)+.03*sine(60), gaps)
        self.assertLess(ring_error(ref, rumble), .01)
        self.assertGreater(ring_error(ref, release_bands(decay(8), gaps)), 4.)

    def test_damper(self):
        midi = mido.MidiFile(ticks_per_beat=500)
        track = midi.add_track()
        track.extend([mido.Message('note_on', note=60, velocity=50),
                      mido.Message('control_change', control=64, value=100, time=100),
                      mido.Message('note_off', note=60, time=150),
                      mido.Message('control_change', control=64, value=0, time=500)])
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)/'test.mid'
            midi.save(path)
            note, = read_notes(path, 1)
            self.assertAlmostEqual(note.end, .25)
            self.assertAlmostEqual(note.damp, .75)


if __name__ == '__main__':
    unittest.main()
