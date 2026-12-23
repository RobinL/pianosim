"""Interpret the Mutopia Op. 9 No. 2 score. Run from project root with mido.
See music/README.md for the edition and performance credits.
"""
from collections import defaultdict
from itertools import accumulate
from math import sin, pi
from random import Random
import mido

score = mido.MidiFile("music/chopin-op9-2.mid")
rng = Random(92)
# Seconds per eighth, grouped in dotted quarters. Let phrase ends breathe,
# accelerate through the closing octaves and give the cadenza its own clock.
pulse = [
    [.57,.52,.54,.54], [.51,.55,.49,.55], [.53,.51,.56,.60], [.52,.49,.56,.63],
    [.54,.47,.51,.47], [.45,.45,.53,.57], [.53,.54,.54,.61], [.49,.46,.57,.56],
    [.55,.50,.57,.59], [.49,.49,.56,.69], [.52,.48,.55,.54], [.53,.46,.45,.60],
    [.54,.47,.48,.46], [.45,.43,.51,.56], [.54,.51,.53,.59], [.50,.50,.58,.53],
    [.55,.52,.55,.59], [.49,.48,.56,.67], [.52,.48,.55,.55], [.51,.45,.46,.61],
    [.54,.49,.50,.46], [.46,.46,.52,.57], [.52,.51,.55,.60], [.51,.49,.59,.67],
    [.56,.52,.54,.58], [.52,.46,.49,.45], [.52,.46,.44,.46], [.45,.48,.54,.61],
    [.52,.46,.56,.63], [.46,.42,.40,.39], [.38,.36,.43,.51],
    [.37,.30,.39,.51], [.48,.21,.17,.15], [.14,.13,.14,.15], [.17,.21,.34,.55],
    [.53,.49,.53,.60], [.64,.72,.60,.60]
]
# Melody targets for the four beats of each bar, including the climactic
# octaves and the return to pianissimo. The pickup precedes bar 1.
voice = [
    [76,68,71,65],[77,85,75,69],[69,76,68,64],[82,78,69,58],
    [75,68,70,63],[68,82,81,66],[70,74,70,63],[86,83,72,62],
    [67,68,56,51],[58,61,60,55],[91,81,77,70],[72,65,62,70],
    [80,70,74,65],[70,84,82,70],[69,74,69,62],[91,79,76,64],
    [68,65,56,52],[54,60,60,58],[92,83,73,66],[69,62,60,68],
    [79,72,76,70],[71,84,85,70],[74,78,72,66],[92,82,78,63],
    [62,68,75,62],[55,62,66,68],[64,58,61,73],[72,67,62,54],
    [59,68,79,63],[86,91,92,94],[94,92,100,102],
    [109,99,93,82],[72,63,68,75],[81,87,80,72],[69,61,54,51],
    [52,54,50,47],[48,43,39,36]
]
durations = [.585]
for bar, row in enumerate(pulse,1):
    for beat, dt in enumerate(row):
        for part in range(3):
            d = dt * (1.07,.945,.985)[part]
            if beat == 3 and part == 2 and bar in (3,4,7,10,12,15,18,20,23,24,28,29,31,35,36):
                d *= 1.28
            if bar == 32 and beat == 3: d = .55
            if bar == 33 and beat == 0 and part == 2: d = .245
            if bar == 35 and beat == 2: d *= .77 + .23*part
            if bar == 37 and beat == 2: d = .8
            # Allow time before leaps and ornaments, and recover some of it
            # on the way down. Eighth-note positions include the pickup.
            q = len(durations)-1
            lean = {2:.11,3:.12,4:-.13,5:-.08,8:.08,10:-.07,11:.13,
                    13:.12,14:.24,15:-.12,16:-.08,21:-.06,26:.07,33:.09,
                    36:.09,37:-.1,39:-.11,40:-.09,41:.19,46:.1,47:.16}
            if bar<32:
                d *= 1+lean.get(q,0)+.038*sin(q*.78)+.022*sin(q*1.71)
            durations.append(d)
clock = list(accumulate(durations,initial=.09))
def time(q):
    i = int(q+1)
    return clock[i]+(q+1-i)*durations[i] if i<len(durations) else clock[-1]

notes = []
for hand,track in enumerate(score.tracks[1:]):
    tick = 0
    started = {}
    for msg in track:
        tick += msg.time
        if msg.type != 'note_on': continue
        q = tick*2/score.ticks_per_beat-1
        if msg.velocity:
            started[msg.note] = q
        else:
            start = started.pop(msg.note)
            notes.append([start, q, msg.note, hand])

# LilyPond leaves engraved turns and trill marks silent in the MIDI.
for note in notes[:]:
    q, end, key, hand = note
    if hand: continue
    if q == 14 and key == 72:
        note[1] = q+.28
        for i,pitch in enumerate([74,72,71,72]):
            notes.append([q+.28+i*.18,q+.46+i*.18,pitch,0])
    if q in (72,168,264) and key == 77:
        note[1] = q+.37
        n = {72:12,168:14,264:16}[q]
        for i in range(n):
            a = .37 + (end-q-.37)*(i/n)**.91
            b = .37 + (end-q-.37)*((i+1)/n)**.91
            notes.append([q+a,q+b,79 if i%2==0 else 77,0])

chords = defaultdict(list)
for q,end,key,hand in notes:
    chords[q,hand].append(key)
played = []
for q,end,key,hand in sorted(notes):
    bar = int(q//12)+1
    beat = int(q%12//3)
    part = q%3
    top = max(chords[q,hand])
    level = voice[bar-1][beat] if bar else 63
    length = time(end)-time(q)
    delay = rng.uniform(-.007,.007)
    if hand:
        bass = part==0 and key<55
        velocity = (level*.59 + 6 if bass else level*.445 + (4 if part==1 else 1))
        velocity += 2 if top==key else -2
        velocity += 1.9*sin(q*.66) + 1.4*sin(q*1.7)
        delay += (key-min(chords[q,hand]))*.0008
        length *= .58 if bass else .75
        if bar==32: velocity = 74-q%12*1.9
        if bar==37: length=time(end)-time(q)
    else:
        velocity = level - min(17,(top-key)*1.6)
        if part!=0: velocity -= 4
        if end-q<=.55 and bar<32: velocity -= 5
        if bar in (33,34,35):
            velocity += 3*sin(q*pi)-6
            if 386<=q<412:
                velocity=49+29*sin(pi*(q-386)/26)**1.7+3*sin(q*pi)
                delay+=.004*sin(q*4.1)
        if bar in (12,20) and q%12>=3: length *= .56
        if bar in (7,15,23) and q%12==3: length *= .42
        if q in (11,47): velocity=57
        if 14<=q<15: velocity=61+10*(q-14)
        if bar in (7,15,23) and 0<q%12<3: velocity=55+4*sin(2*q)
        delay += (.033 if part==0 else .008) + .014*sin(q*.82)
        if bar in (33,34,35) or end-q<.3: delay*=.24
        length *= 1.015
    v = round(velocity+rng.uniform(-2.1,2.1))
    # Give the right hand room to lean on the long opening notes.
    if not hand and 0<=q<372 and end-q>=1:
        delay+=.042*sin(q*.64)+.019*sin(q*.26)
    onset = time(q)+delay
    played.append([onset,key,v,onset+length])

events=[]
# Merge near-unisons between staves and lift before the next hammer strike.
last={}
for t,k,v,off in sorted(played):
    if k in last and t-last[k][0]<.027:
        last[k][2]=max(last[k][2],v)
        last[k][3]=max(last[k][3],off)
        continue
    if k in last: last[k][3]=min(last[k][3],t-.016)
    last[k]=[t,k,v,off]
    events.append(last[k])
messages=[]
for t,k,v,off in events:
    messages.extend([(t,144,k,v),(off,128,k,55)])

# Clear previous harmony just after the bass speaks, then catch the new bass.
for q in range(0,373,3):
    bar = q//12+1
    if bar in (12,20) and q%12==9: continue
    if bar in (25,26,29) and q%6: continue
    messages.append((time(q)+.006,176,64,0))
    if bar in (12,20) and q%12==6: continue
    messages.append((time(q)+(.092 if bar<30 else .075),176,64,127))
for q in (380,386,396,404,412,420,426,432,438):
    messages.extend([(time(q),176,64,0),(time(q)+.12,176,64,108 if q<420 else 127)])
messages.append((time(444)+1.05,176,64,0))

midi = mido.MidiFile(type=0,ticks_per_beat=500)
track=midi.add_track('Chopin - Nocturne Op. 9 No. 2 - PianoSim')
track.append(mido.MetaMessage('copyright',text='Mutopia 1590 - Renato Biolcati Rinaldi, PianoSim interpretation, CC BY-SA 3.0'))
track.append(mido.MetaMessage('set_tempo',tempo=500000))
previous=0
for t,cmd,k,v in sorted(messages):
    tick=round(t*1000)
    track.append(mido.Message.from_bytes([cmd,k,v]).copy(time=tick-previous))
    previous=tick
midi.save('music/nocturne.mid')
print(len(events),'strikes,',previous/1000,'seconds')
