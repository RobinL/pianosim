# PianoSim

[Play PianoSim in your browser](https://www.robinlinacre.com/pianosim/). For a hardware keyboard, use Chrome or Edge and choose **Connect MIDI**.

One physically modelled grand for the browser. The included build runs locally, without a package manager, CDN or recorded piano samples.

```sh
python3 -m http.server 8066 --bind 127.0.0.1
```

Open [the piano](http://127.0.0.1:8066/) in a current Chrome browser. For a remote deployment, serve the directory over HTTPS. The app needs AudioWorklet, WebAssembly SIMD and a 44.1 kHz AudioContext. The Web Audio implementation handles conversion to the output device.

## Play

- Click, touch or slide across the keyboard. Strike closer to the front for more velocity. A plays middle C by default. Shift softens computer-keyboard notes. Z and X move the playing range.
- Hold Space or click Sustain to latch. Escape releases keys and stops the demo. Drag knobs vertically or use the arrow keys when focused. Double-click a knob to reset it.
- Connect MIDI listens to all available inputs, including note velocity and CC64, CC66 and CC67. MIDI plays all 88 notes regardless of the visible range.
- **Visible keys** below the keyboard offers Auto, 25, 37, 49, 61, 76 and 88 keys. Drag the slider for any size from 13 to 88. The browser remembers your choice. Auto adjusts to screen size and demo playback.
- Play demo starts Chopin’s Nocturne in E-flat major, Op. 9 No. 2. The menu also includes the short original study, rendered in Nocturne.wav. The download icon renders the selected piece locally to stereo PCM WAV with the current tone and room settings at a fixed playback volume.
- [Sympathetic strings](http://127.0.0.1:8066/?piece=sympathetic) repeats a middle C and a C major chord with the lower octave silently held in blue. Set Room to zero to isolate the instrument or listen to the [dry WAV](music/sympathetic-strings-dry.wav). To try it manually, hold Q and press A. Release Q, keep A down, then strike and release K. Listen for the still-open middle C ringing at its second partial. Release A to damp it.
- [Sustain and release](http://127.0.0.1:8066/?piece=resonance) starts with D2 and D5. Listen to the same G minor ninth chord played briefly at 8.7 seconds, then with sustain at 11.4 seconds. The pedal comes up at 14.3 seconds. Turn Room down to hear the dampers in isolation or listen to the [default stereo WAV](music/sustain-and-release.wav).
- Pause, resume or drag the timeline to a passage. Seeking reconstructs held notes and pedal position, with an approximate restart of the sound. The full preceding resonance history is only available during uninterrupted playback. At octave zero the desktop keyboard expands to show both hands.
- See the [music credits and MIDI build instructions](music/README.md). The Chopin performance uses a local Standard MIDI file. No audio from the reference recordings is in the instrument. Keep the local references and browser test downloads out of a public deployment.

## Design

The C++ preparation tool uses the MIT-licensed [coopiano](https://github.com/peterc/coopiano/tree/bba9e06713552fadf33d93490526ae9c2ab66112) header by Peter Cooper, included with its notice in vendor/. Our patch exposes the phase spread between the left and right soundboard microphones. The generated `grand.bin` (format 4) contains five synthetic stereo radiation responses, 192 plate modes, 88 sets of damper resonance frequencies, then 88 sets of bridge coordinates, poles, damper losses, coupling weights, impulses and short attack corrections. Each key uses 13 nonlinear hammer solves. We keep up to 160 modes, ranking by strength and decay across velocities. We extrapolate the free vibration back to key-down and store the difference from the contact simulation over the first 25 ms. A separate 256-sample ramp brings in the lateral response. A cross-energy term reduces cancellation when blending neighbouring velocities.

### Strike and sustain

Compressed felt passes more upper harmonics on strong strikes. A small tension increase at impact relaxes over the next few hundred milliseconds. Adjacent wires vary slightly in bending stiffness. The two directions of vibration on each wire have slightly different frequencies and losses, so the overtones beat at different rates. The central wire carries more of the late treble sound to reduce deep cancellations. The treble also has a short impact and two weak ringing modes to approximate the duplex scale.

The latest voicing gives the slow vibration of the wound strings more weight, adjusts treble string stiffness and changes the relative losses of each direction of vibration. A smooth correction to the first four partials and the remaining upper spectrum varies by register. A second, smaller correction covers broad frequency bands of the synthetic board. Both curves were informed by offline fits. The extra filtering happens while preparing the instrument.

The WebAssembly SIMD kernel in `strings.c` maintains the complex state of each mode across strikes. It drives four overlapping regions along the bridge. A fifth signal carries lateral motion to a separate pattern of board resonances. This lets the stereo image evolve as the more strongly radiating motion dies away. A fourth-order crossover blends a more coherent low-frequency response with the board modes. The bank builder checks three dynamics in stereo and mono and applies one bounded correction per key relative to its neighbours.

The builder also estimates how strongly both microphones receive each fundamental relative to nearby frequencies. A bounded adjustment fills weak notes around middle C. In the treble, the second and third partials retain more energy as the initial attack fades. Two short reflected paths vary the phase between microphones with frequency and bridge position. The builder limits the side signal relative to the centre to protect mono playback. All of this is baked into the bank.

### Reciprocal bridge

The struck and sympathetic wires share the same oscillators. Each wire can exchange energy through up to 22 direct and 12 lateral partials, rising to 36 and 20 in the bass, subject to a 7.2 kHz cutoff and pruning. Small differences in coupling between wires on one key let their relative motion affect the bridge. Short duplex segments beyond the bridge remain coupled when the felt seats. Four coordinates represent each key on the bridge. Two oscillatory shapes describe local bending, and two describe broader motion and rocking. The plate builder ranks the bending modes of an idealised rectangular plate with unequal stiffness along and across the grain. It samples each mode along a curved bridge and projects those displacements onto the same four shapes.

The 192 lowest modes participate in the reciprocal solve. The same moving plate states also drive two microphone signals directly. Each mode has its own stereo weights from a pair of position samples blended toward the centre in the bass, with attenuation at high spatial orders. These signals reach the mix after 128 samples of travel time. Five fixed convolution paths still carry the main string and action sound. This is a hybrid approximation. It omits detailed ribs, cutouts, rim motion and a measured radiation field. The two paths can overlap in frequency.

Listen to the [isolated live plate](music/soundboard-only.wav) alongside the [full sustain study](music/sustain-and-release.wav). The solo file has no room sound and its peak is normalised to 0.65 for audibility. Regenerate it with the following command.

```sh
node tools/search-render.mjs plate grand.bin | ffmpeg -f f32le -ar 44100 -ac 2 -i - -c:a pcm_s16le music/soundboard-only.wav
```

For each active mode, a row of G gives four coupling weights. The weights on the speaking lengths scale with clearance u as u(1 + 0.58(1 − u)). Each multi-wire key adds one local column proportional to its own coupling weights. These local columns represent shared losses at the wire terminations. Each sample projects the current modal coordinates x onto the four bridge shapes, applies a shared impulse F and advances the damped oscillators.

```text
F = 2 (I + GᵀG)⁻¹ Gᵀx
x ← x − G F
```

Eliminating the local columns analytically leaves a shared 4×4 inverse that stays constant within an event-free audio block. In the absence of external drive, this step decreases the squared norm by ‖F‖², while individual modes can gain energy. A hammer strike or moving pedal supplies energy. The norm is a stability measure in model coordinates, without calibration in joules.

### Release and room

The dampers seat over roughly 41–50 ms, more slowly in the bass. The shorter upper dampers apply less drag as the felt meets the wire. The top 19 keys stay open. Felt drag acts on modal velocity with nonlinear pressure, scaled by the direction of motion and the standing wave under the width of the damper. A fraction of the intercepted motion excites four quieter resonators per key, which fade independently after release. Key impacts and returns excite the board. Pedal movement briefly excites the case and open strings.

Web Audio convolves the bridge signals with the board responses, then applies tone, a stereo room and a soft limiter. The room impulse is built at setup using short clusters of early reflections and eight feedback delay lines with frequency-dependent loss. Each input has its own path to each output. The room control can silence all four paths while retaining the soundboard and release resonances. Offline export uses the same graph and a sample-timed event list.

The model approximates re-strikes by superposition. It does not re-solve hammer compression against the moving strings. The bridge shapes and modal losses are approximate. Upper partials outside the coupled bank decay independently, and the four residual damper resonances feed only the output. The soft pedal reduces hammer speed instead of shifting the action. Very soft strokes below the first prepared velocity scale that impulse. For further tuning, compare isolated bass notes and high treble releases against a dry acoustic grand.

## Rebuild and check

Use a C++17 compiler, Make, Node 22.12+ and uv with Python for Zig 0.14.1, or run `make ZIG=zig` with Zig installed. The data builder targets little-endian machines. Rebuild both assets together after layout changes. The Node calibration step applies the saved settings to the newly compiled bank.

```sh
make -B
node tools/test-calibration.mjs
node tools/test.mjs
node tools/test-bridge.mjs
node tools/sympathy.mjs .
node tools/test-midi.mjs
node tools/bench.mjs
uv run --with numpy --with scipy python tools/voicing.py
```

The tests exercise the raw bridge output, including a middle-C sweep over all MIDI velocities, lateral motion and chord decay. The bridge test compares silent octave and semitone receivers, measures the change in the source wire group, disconnects the plate in a control run and checks free decay with all 88 keys open. The voicing scan checks the first 218 ms of the prepared strikes through the board, before room effects, live coupling and tension changes. The benchmark stresses repeated sustained chords with 128-frame blocks in Node. Its timings exclude soundboard and room convolution, browser scheduling, hardware I/O and controller latency.

## License

The software is MIT licensed. Keep LICENSE and vendor/LICENSE with redistributions, including builds containing the model data. The Chopin edition, interpreted MIDI and associated Chopin audio examples are separately licensed under [CC BY-SA 3.0](music/README.md).

## Listening and measuring

[Compare the performances](http://127.0.0.1:8066/compare.html#297) with Space for playback. Press A for the reference, B for the new PianoSim or C for the previous build. All sources share an audio clock. Matching attenuates the louder renders to the quietest integrated level, with fixed gains across each piece. The optional `previous.wav` is the earlier 192-mode board with fewer coupled partials. The local archive retains the 48-mode build under `pre-sympathetic.wav`.

Open **Acoustic measurements** under the player. Select the [bass D fundamental](http://127.0.0.1:8066/compare.html?measure=tone-0-1#964) or [treble A](http://127.0.0.1:8066/compare.html?measure=tone-1-1#118) to inspect a partial. Click on a curve to seek. The residual switch plays the short excerpt left after subtracting estimated pitched components. The [analysis guide](tools/ACOUSTICS.md) explains the measurements, data requirements, limitations, optional YAMNet comparison and parameter fits.

```sh
uv run --with numpy --with scipy --with mido python tools/test-acoustics.py
uv run --with numpy --with scipy --with mido python tools/acoustics.py previous pianosim --out references/analysis --fit
```

### Joint optimisation

An [offline optimiser](tools/ACOUSTICS.md#joint-parameter-optimisation) adjusts 45 parameters for touch, level, modal loss, damper drag, coupling and soundboard radiation. It renders candidate instruments through the WebAssembly core. Five passages drive the fit. Three others select the strength of the change. The new fit starts from the previous tuning on the expanded model. Validation selected the full change. Calibration adds no real-time processing. The eight separate clips below were excluded from both fitting and selection.

### Measured changes

The first pair of columns covers the eight performances used during development. The second pair covers eight other local PianoBench clips (217, 288, 307, 308, 551, 638, 676 and 682). These clips were excluded from fitting. They have been used to check earlier builds, so this is a regression check. Each track with a valid estimate counts equally. Lower means closer to the reference for that measurement.

| Measurement error | Previous | Current | Separate clips, previous | Separate clips, current |
|---|---:|---:|---:|---:|
| Partial frequencies (cents) | 3.43 | 3.43 | 3.23 | 3.19 |
| Partial levels at attack (dB) | 3.64 | 3.67 | 3.56 | 3.62 |
| Partial levels during body (dB) | 3.76 | 3.75 | 4.12 | 4.12 |
| Sustained partial levels (dB) | 3.99 | 3.96 | 4.57 | 4.57 |
| Spectral centroid (Hz) | 49.48 | 48.87 | 58.73 | 62.13 |
| Spectral spread (Hz) | 44.66 | 43.98 | 67.60 | 65.62 |
| Compressed auditory pattern (%) | 15.67 | 15.59 | 17.29 | 17.43 |
| Release level (dB) | 4.10 | 3.85 | 1.77 | 2.05 |
| Pitched decay after release (dB) | 2.75 | 2.72 | 2.44 | 2.50 |
| Residual energy fraction (dB) | 2.64 | 2.61 | 3.17 | 3.12 |
| Modulation at 0.5–3 Hz (dB) | 0.89 | 0.90 | 0.85 | 0.86 |
| Modulation at 3–10 Hz (dB) | 1.52 | 1.58 | 1.73 | 1.75 |
| YAMNet cosine distance | 0.1628 | 0.1625 | 0.1655 | 0.1605 |

Over the opening 20 seconds of each comparison (or less for shorter pieces), pitched release error was 2.29 dB on the old model, 2.26 dB with wider coupling alone and 2.07 dB after optimisation. The error in 3–10 Hz modulation moved from 1.48 to 1.40 to 1.52 dB. The optimiser therefore gave up some of the improvement in beating. These excerpts overlap with fitting and selection. Release levels were less accurate on the separate clips.

### Listening for sympathetic motion

In the [dry upper harmonics demo](http://127.0.0.1:8066/?piece=overtones), G5, C6 and a chord each sound twice. The second time, blue keys show the silently held bass notes. The [amplified difference](music/upper-partials-difference.wav) subtracts a second render with those bass dampers closed, and raises the result by 35.3 dB before 16-bit export. It includes the change in the struck notes from the additional bridge load. To regenerate it, run [the difference script](tools/upper-difference.js) from the piano page.

The number of directly coupled string modes rose from 2,421 to 6,026 including 90 duplex modes. At 290 ms after releasing G5, a silently held C2 retained −44.33 dB relative to the initial excitation, up from −68.37 dB. For C6 exciting C2, the same measurement rose from −77.64 to −58.71 dB. The C3 response to C4 dropped from −28.37 to −30.48 dB. These are internal energy ratios before radiation and room effects. They show that more upper partials can respond, without establishing how loud the effect should be on an acoustic piano.

### Original spectral comparison

With ffmpeg on the path and the local files in place, run the following to check both versions.

```sh
uv run --with numpy python tools/compare.py previous pianosim
```

The script prints the LUFS differences used in comparisons.js. It then matches integrated loudness and compares simultaneous 23 and 93 ms windows. It measures absolute error in the audio envelope and in roughly third-octave spectral bands, weighting louder components more heavily. Windows more than 35 dB below the reference's 95th percentile are excluded. Each performance counts equally in the mean.

| Mean absolute error relative to Pianoteq | Previous | Current |
| --- | ---: | ---: |
| Envelope across eight performances | 1.59 dB | 1.58 dB |
| Spectral bands across eight performances | 3.41 dB | 3.39 dB |
| Left/right similarity across eight performances | 0.272 | 0.273 |
| Dry [Scarlatti](http://127.0.0.1:8066/compare.html#118) at 44.04 s, 1.10 s window | 2.23 dB | 3.49 dB |
| Dry [Beethoven](http://127.0.0.1:8066/compare.html#959) at 67.81 s, 1.25 s window | 3.88 dB | 4.89 dB |
| Level during the [five-second bass D](http://127.0.0.1:8066/compare.html#964) at 14.09 s | 0.90 dB | 0.49 dB |
| Level after [six chord releases](http://127.0.0.1:8066/compare.html#183) | 1.26 dB | 1.36 dB |

The stereo measure compares left/right similarity in each frequency band, using the real cross-power divided by mean channel power. We average the absolute difference from the reference, weighted by the square root of reference band power. The last four rows use stereo power in 50 ms windows including quiet frames. Each chord release counts equally, starting at key or pedal lift and continuing for up to 1.2 seconds or the end of the excerpt.

### Schubert sonata

The [Schubert comparison](http://127.0.0.1:8066/compare.html#schubert) uses files in the ignored directory `references/schubert/`. Keep these files separate from the MIT distribution.

- [Modartt C. Bechstein demo](https://media.modartt.com/audio/pianoteq9/bechstein/Schubert%20-%20Sonata%20in%20A%20Major%20D.%20664%20-%20Leyla%20Kabuli.mp3) as `pianoteq.mp3`
- [Leyla Kabuli performance](https://forum.modartt.com/uploads.php?file=Schubert+-+Sonata+in+A+Major+D.+664+-+Leyla+Kabuli.mid) as `performance.mid`, from [Philippe Guillaume's post](https://forum.modartt.com/viewtopic.php?id=7784)
- `pianosim.wav` is a cached render. After changing the engine, run the following in the local page's browser console and save the download over that file.

```js
const {readPerformance} = await import('./midi.js')
const {render} = await import('./render.js')
const midi = await fetch('references/schubert/performance.mid')
const score = readPerformance(await midi.arrayBuffer())
const duration = 154
const excerpt = score.filter(([time]) => time < duration)
await render([...excerpt, [duration, -1, 0]], .41, .5, 'pianosim')
```

After regenerating the local WAVs, run tools/compare.py and update the LUFS differences in comparisons.js.

### More local comparison pairs

The selector in compare.html also loads seven locally cached pairs under
`references/pairs/<id>/`. These research files are excluded from Git. The
recordings, MIDI and new comparison renders are for noncommercial
evaluation under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

- 118, 297 and 959 are the opening 90 seconds of room i from [Hanwen Zhang’s Pianoteq 8 dataset](https://zenodo.org/records/15659089). Each uses the corresponding original [MAESTRO v3 MIDI](https://magenta.tensorflow.org/datasets/maestro). PianoSim room gain is zero for these comparisons.
- 73, 964, 183 and 140 are short passages from [G-CLef’s PianoBench](https://huggingface.co/datasets/gclef-cmu/pianobench) using the dataset question IDs. PianoSim uses its normal room setting. Passage 140 opens at 3.5 seconds to skip leading silence.

Each directory contains performance.mid, a type 0 copy merged with mido
(merged.mid), pianoteq.wav and pianosim.wav. Use merged.mid with the
render procedure above, filter to the duration in comparisons.js and set
the room argument accordingly. Recheck loudness over that same duration.
