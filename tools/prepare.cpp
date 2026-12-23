#include <array>
// Compile the nonlinear hammer model into a bank of modal impulses.
// coopiano bba9e06713552fadf33d93490526ae9c2ab66112 (see vendor/LICENSE).
#include "../vendor/piano.hpp"
#include <map>
#include <cstdio>
using namespace piano;
using namespace piano::detail;
using C = std::complex<double>;
constexpr int layers=13, limit=160, head=1102, lateral_head=256;
void emit(double x) { float f=x; assert(std::isfinite(f)); fwrite(&f,4,1,stdout); }

struct Mode {
    C pole, impulse[layers]{};
    double importance=0, damper=1, port=0, relief=0;
    bool lateral=false;
};

double smooth(double x){
    x=std::clamp(x,0.,1.);
    return x*x*(3-2*x);
}

double wound_blend(int midi){
    return smooth((midi-24.)/10.)*(1-smooth((midi-40.)/10.));
}

// Separate the decay of the initial, bridge-facing motion from the
// more weakly radiating vibration. Keep the latter audible between
// unison beats, especially between C5 and C6.
void voice_decay(Phasor &p, bool slow, int midi, int wire){
    if(p.longitudinal)return;
    double f=std::arg(p.step)*FS/(2*PI);
    const double treble=smooth((midi-69.)/10.)*(1-.82*smooth((midi-84.)/14.));
    const double wound=wound_blend(midi);
    if(p.fundamental){
        if(!slow){
            double target=3.43+.64*smooth((midi-76.)/9.);
            p.sigma+=(target-p.sigma)*.88*treble;
        } else {
            p.sigma+=1.15*treble;
        }
        // Let the lower strings sustain the pitch underneath their buzz.
        p.sigma*=1.-.28*smooth((midi-35.)/7.)*(1-smooth((midi-54.)/12.));
        p.sigma+=wound*((slow?.31:1.46)-p.sigma)*.78;
    } else {
        // Wound strings radiate strongly near the lowest board modes.
        // Keep the octave from hanging on long after the rest has faded.
        double low=1-smooth((f-150)/140.);
        p.sigma+=wound*((slow?.26+.18*low:1.13+.53*low)-p.sigma)
                 *.65/(1+std::pow(f/1300,4));
        p.sigma*=1.-(slow?.39:.24)*treble/(1+std::pow(f/6200,4));
        // Shorter upper partials let the attack settle into a rounder tone.
        p.sigma+=(slow?.54:1.05)*smooth((midi-42.)/18.)
                 *smooth((f-400)/740.)/(1+std::pow(f/3700,4));
    }
    // Treble overtones need a slower component after the hammer has
    // left. Let the first few harmonics carry across the next notes.
    double singing=smooth((midi-63.)/11.)*(1.-smooth((midi-86.)/12.));
    if(!p.fundamental){
        p.sigma*=1.-singing*(slow?.36:.39)/(1+std::pow(f/4200.,4));
    }else{
        p.sigma*=1.-.11*smooth((midi-38.)/7.)*(1.-smooth((midi-54.)/9.));
        p.sigma*=1.+.20*std::exp(-.5*std::pow((midi-70.)/2.25,2));
        p.sigma*=1.-(slow?.16:.05)*singing+.12*smooth((midi-81.)/4.);
    }
    // The two directions see different bridge admittances. Spread the
    // slow modes by fractions of a hertz, with a different splitting for
    // each partial and wire. Fixed for the life of the instrument.
    double shape=std::sin(.83*midi+2.3*wire+.012*f);
    double split=slow ? (.10+(.31+.12*singing)*shape)*f/(f+475.) : 0.;
    // Winding irregularity separates the two planes of vibration
    // even at low frequencies. Roll off the extra split above the bass.
    if(slow && wound>0){
        double low=smooth((f-85.)/160.);
        split*=.42+.58*low;
        split+=wound*low*(.075+.145*shape)*f/(f+145.)/(1+std::pow(f/920.,2));
    }
    p.sigma*=1.+(slow?.23:.08)*shape;
    // Hold the lower partials through the transition from the initial
    // attack to the slower, more lateral vibration of a wound string.
    p.sigma*=1.-wound*(slow?.036:.16)/(1+std::pow(f/680.,4));
    if(slow && !p.fundamental)p.sigma*=1.-.18*smooth((f-400.)/1200.);
    p.step=std::polar(std::exp(-p.sigma/FS),2*PI*(f+split)/FS);
}

using Regions=std::vector<std::vector<double>>;
struct StrikeBank {
    std::vector<Mode> modes;
    int lateral=0;
    double residual[layers][head]{};
    double ramp[layers][lateral_head]{};
    double rms[layers]{}, cross[layers]{};
    double level=0;
    C receiver[4]{};

    void write(double gain) const {
        emit(modes.size());
        emit(lateral);
        for(auto &m:modes){
            // Remove a share of the isolated-mode loss. The same energy
            // can now leave through the common bridge during performance.
            C free=m.pole*std::exp(m.relief/FS);
            emit(free.real()); emit(free.imag()); emit(m.damper); emit(m.port);
        }
        for(int l=0;l<layers;l++){
            for(auto &m:modes){
                C z=m.impulse[l]*gain;
                emit(z.real()); emit(z.imag());
            }
            for(double value:residual[l])emit(value*gain);
            for(double value:ramp[l])emit(value*gain);
            emit(rms[l]*gain);
            emit(cross[l]*gain*gain);
        }
    }
};

// Measure a mix of stereo and mono energy through the actual bridge region,
// before any room coloration. This runs only when constructing the bank.
double radiated_level(int midi, const double *signal, const double *lateral, int n, const Regions &L, const Regions &R){
    const double pos=3.*(midi-21)/87.;
    const int region=std::min(2,int(pos));
    const double t=pos-region;
    std::vector<double> l(n),r(n),x(signal,signal+n),outL,outR;
    for(int i=0;i<n;i++){
        l[i]=(1-t)*L[region][i]+t*L[region+1][i];
        r[i]=(1-t)*R[region][i]+t*R[region+1][i];
    }
    piano::convolve_stereo(x,l,r,outL,outR);
    std::vector<double> extraL,extraR;
    std::copy_n(lateral,n,x.begin());
    std::copy_n(L[4].begin(),n,l.begin());
    std::copy_n(R[4].begin(),n,r.begin());
    piano::convolve_stereo(x,l,r,extraL,extraR);
    double power=0;
    for(int i=0;i<n;i++){
        outL[i]+=extraL[i];
        outR[i]+=extraR[i];
        const double mid=(outL[i]+outR[i])*.5;
        power+=.35*(outL[i]*outL[i]+outR[i]*outR[i])+.3*mid*mid;
    }
    return 10*std::log10(power/n);
}

// Estimate the force needed to maintain the pitch after the attack.
// Apply a bounded correction relative to nearby frequencies. Combining both
// ears and both polarisations avoids equalising away the unison beating.
double body_trim(int midi,double f,const Regions &L,const Regions &R){
    double pos=(midi-21)/29.;
    int r=std::min(2,int(pos));
    double t=pos-r;
    auto level=[&](double freq){
        double power=0;
        C step=std::polar(1.,-2*PI*freq/FS);
        for(auto *ear:{&L,&R}){
            C main=0,extra=0,z=1;
            for(int i=0;i<16384;i++,z*=step){
                main+=z*((1-t)*(*ear)[r][i]+t*(*ear)[r+1][i]);
                extra+=z*(*ear)[4][i];
            }
            power+=.80*std::norm(main)+.20*std::norm(main+extra);
        }
        return power;
    };
    double local=0;
    for(int j=-6;j<=6;j++)local+=level(f*std::exp2(j/30.))/13;
    double dip=10*std::log10((local+1e-8)/(level(f)+1e-8));
    return std::clamp(.70*dip,-1.4,4.8)*smooth((midi-44.)/10.)*(1.-smooth((midi-63.)/13.));
}

// Smooth readout corrections for the lowest four partials and the
// remaining upper spectrum. Knots every major third, lightly regularised
// towards zero where the observed partial is masked by other voices.
double partial_trim(int midi,int index){
    constexpr double db[][16]={
        {-.5,-1.8,-2.4,-1.4,-.2,-1,.7,2.8,-.1,1.3,-.1,.5,1,.7,1.4,-.5},
        {.2,.1,-.3,.6,.5,-2,-.7,0,0,-.5,.8,1.4,-2.5,2.2,1.3,-.3},
        {2.9,2.3,.9,-.4,-.7,2.7,2.2,2.2,-1,-1.4,.5,2.6,1.2,3,2.3,1.1},
        {.4,.1,-.4,-.6,3,.9,-2.2,0,1.9,-.3,1.9,2.4,1.6,.8,.2,0},
        {-.2,.6,.9,-1.4,-2.6,-2.3,-1.6,1.2,1.4,.8,.6,.4,-.1,-.1,0,0}
    };
    const auto &row=db[std::min(index,4)];
    double at=std::clamp((midi-32.)/4.,0.,15.);
    int i=std::min(14,int(at));
    double t=at-i;
    return .94*((1-t)*row[i]+t*row[i+1])*smooth((midi-22.)/12.)*(1.-smooth((midi-87.)/12.));
}

void compile_key(int midi, StrikeBank &bank, const Regions &L, const Regions &R) {
    Voicing v;
    v.strings.unison_detune_scale=.56;
    v.strings.treble_unison_detune=.77;
    v.strings.bridge_coupling=.87;
    const double bass=1-smooth((midi-42.)/17.);
    v.tone.bridge_curve_scale=.04+.56*bass;
    v.hammer.velocity_exponent=1.42;
    v.hammer.stiffness_scale=.70;
    v.hammer.mass_scale=1.30-.16*bass*smooth((midi-24.)/7.);
    v.strings.inharmonicity_scale=.86+.35*smooth((midi-62.)/15.)-.14*smooth((midi-86.)/12.);
    v.tone.fundamental_boost_db=1.65+2.4*bass;
    v.tone.mid_frequency_hz=550;
    v.tone.mid_gain_db=-1.10;
    v.tone.mid_width_octaves=.63;
    v.strings.horizontal_ratio=.43;
    v.hammer.felt_width_scale=1.40-.46*smooth((midi-80.)/12.);
    v.strings.decay_scale=1.12;
    v.tone.lower_overtone_cut_db=1.35;
    auto key=make_key_params(midi,v);
    // Blend the wound bass into the tenor without letting its lowest
    // partial mask the higher notes of a quiet chord.
    key.strike_level_gain*=std::pow(10.,(-.15*smooth((midi-42.)/5.)*(1.-smooth((midi-56.)/7.))
         -.45*smooth((midi-60.)/6.)*(1.-smooth((midi-69.)/4.)))/20.);
    // Bring the wider spacing of treble unisons in gradually. Never
    // boost every string by the same amount at the register break.
    key.det_scale=std::max(key.det_scale,.75*smooth((midi-67.)/12.));
    key.strike_level_gain*=std::pow(10.,(.18*bass+.70*smooth((midi-49.)/10.)
        -.76*smooth((midi-61.)/10.)+2.95*smooth((midi-76.)/10.)
        +1.2*smooth((midi-85.)/12.))/20.);
    // Four weak aftersound modes for the seating damper.
    const auto center=build_string(key,0.);
    for(int i=0;i<std::min(4,center.n_modes);i++)
        if(center.w[i]<6500*2*PI)bank.receiver[i]=std::polar(1.,center.w[i]/FS);
    auto strings=prepare_key_strings(key);
    double core=.58*body_trim(midi,center.w[0]/(2*PI),L,R);
    core+=1.35*std::exp(-.5*std::pow((midi-60.)/2.4,2));
    // Equal nominal pitches, unequal bending stiffness. Spread grows
    // with partial order, so the overtones need not beat in lockstep.
    for(size_t wire=0;wire<strings.size();wire++){
        auto &s=strings[wire];
        double delta=.017*std::sin(1.775*midi+wire*2.1);
        for(int i=1;i<s.n_modes;i++){
            double b=key.B*(i+1)*(i+1);
            double shift=std::clamp(.5*delta*b/(1+b),-.00063,.00063);
            s.w[i]*=1+shift;
            s.wh[i]*=1+shift;
        }
    }
    for(auto &s:strings){
        s.w_br[0]*=std::pow(10.,core/20.);
        for(int i=0;i<s.n_modes;i++)
            s.w_br[i]*=std::pow(10.,partial_trim(midi,i)/20.);
        // Shift energy out of the octave into the fundamental and the
        // fourth and fifth partials on the wound bichords.
        const double wound=wound_blend(midi);
        const double balance[]={.50,-.65,-3.40,5.45,7.5,1.8};
        for(int i=0;i<6 && i<s.n_modes;i++)
            s.w_br[i]*=std::pow(10.,wound*balance[i]/20.);
        for(int i=1;i<s.n_modes;i++){
            double f=s.w[i]/(2*PI);
            double chime=smooth((midi-65.)/11.)*(1-smooth((midi-80.)/12.));
            double presence=smooth((f-980)/1000.)*(1-smooth((f-3100)/2500.));
            double db=-(i==1?5.1:3.8)*chime-(1.95-1.65*bass)*presence;
            db-=1.35*std::exp(-.5*std::pow(std::log2(f/1590.)/.22,2));
            db+=1.25*std::exp(-.5*std::pow(std::log2(f/2240.)/.21,2));
            db-=.62*smooth((midi-52.)/10.)*(1-smooth((midi-69.)/7.))*smooth((f-540.)/640.);
            db+=.95*smooth((f-540.)/550.)*(1-smooth((f-1210.)/430.));
            db-=wound*(3.5*presence+1.7*smooth((f-520.)/600.));
            db+=1.8*std::exp(-.5*std::pow(std::log2(f/300.)/.38,2));
            double middle=smooth((midi-44.)/8.)*(1-smooth((midi-69.)/7.));
            db-=middle*(i==1?.85:i==2?1.75:.35);
            // Give the upper melody a stronger second and third partial
            // to carry it once the hammer noise subsides.
            db+=(i==1?1.50:1.72)*smooth((midi-67.)/8.);
            db+=(i==1?1.6:2.4)*smooth((midi-77.)/8.);
            db-=(i==2?1.4:.45)*std::exp(-.5*std::pow((midi-65.)/4.,2));
            db+=1.25*std::exp(-.5*std::pow((midi-49.)/2.4,2));
            s.w_br[i]*=std::pow(10.,db/20.);
        }
    }
    Options opt;
    opt.knock_gain=1.08-.39*smooth((midi-82.)/12.);
    std::map<std::pair<double,double>,Mode> modes;
    double transient[layers][head]{};
    for(int l=0;l<layers;l++){
        double velocity=(l+1.)/layers;
        // Compressed felt transmits more short-wavelength motion. Apply
        // this to the contact and free response together, before pruning.
        auto strike=strings;
        double hard=smooth((velocity-.44)/.29);
        for(auto &s:strike)for(int i=1;i<s.n_modes;i++){
            double f=s.w[i]/(2*PI);
            // Quiet strokes lose more brilliance before the felt hardens.
            double tilt=(-8.0+11.1*hard)*smooth((f-1400.)/1800.);
            double soft=1.-smooth((velocity-.28)/.34);
            tilt-=1.15*soft*smooth((f-640.)/720.)*(1-smooth((f-2200.)/1400.));
            tilt+=2.75*hard*smooth((f-750.)/950.)*(1-smooth((f-2700.)/1700.));
            s.w_br[i]*=std::pow(10.,tilt/20.);
        }
        auto note=prep_note(key,velocity,12345+midi,opt,NoPreparationTrace{},&strike);
        assert(note.coff<head);
        auto a=transient[l];
        std::copy_n(note.attack.begin(),head,a);
        // Weak ringing of the short string segments beyond the bridge.
        // Approximate a duplex scale near the 2nd, 3rd or 4th harmonic.
        // A finite rise avoids clicking at contact. These modes share
        // the same energy budget and pruning as the played strings.
        double duplex=smooth((midi-54.)/13.)*(1-smooth((midi-91.)/11.));
        if(duplex>0){
            int harmonic=midi<71?4:midi<82?3:2;
            for(int j=0;j<2;j++){
                double freq=key.f0*harmonic*(1.+(j?-.013:.009)+.004*std::sin(midi*1.23));
                double sigma=9.+freq*.002;
                C pole=std::polar(std::exp(-sigma/FS),2*PI*freq/FS);
                auto &m=modes[{pole.real(),pole.imag()}];
                m.pole=pole;
                // Beyond the bridge, felt does not touch these lengths.
                // Zero felt and a live port mark an undamped receiver.
                m.damper=0;
                m.port=duplex*std::sqrt(.34/FS)/(1.+freq/4800.);
                double amp=note.tone_peak_amp*duplex*(.011+.043*hard);
                C z=std::polar(amp,j?1.1:-1.45);
                m.impulse[l]=z;
                m.importance=std::max(m.importance,amp/std::sqrt(sigma));
                for(int i=0;i<head;i++,z*=pole)
                    a[i]+=z.real()*smooth(i/220.);
            }
        }
        // The upper-key action in coopiano excites a shared structural
        // response lasting much longer than the 25 ms attack window.
        // Retain its five decaying modes, leaving their rise in the
        // residual already copied above. No sampled audio is involved.
        if(note.attack.size()>head){
            const double body=smooth(std::log2(key.f0/midi_to_freq(68.))*1.5);
            const double scale=.20*body*2.2*opt.knock_gain*note.tone_peak_amp*
                               knock_velocity(velocity,key.f0);
            constexpr double freq[]={89,117,163,231,277};
            constexpr double weight[]={1,.65,.32,.20,.28};
            for(int j=0;j<5;j++){
                C pole=std::polar(std::exp(-(8+.01*freq[j])/FS),2*PI*freq[j]/FS);
                auto &m=modes[{pole.real(),pole.imag()}];
                m.pole=pole;
                m.damper=0;
                m.impulse[l]=C(0,-scale*weight[j]);
                m.importance=std::max(m.importance,scale*weight[j]);
            }
        }
        int transverse=0, string_index=-1, partial=0;
        for(auto &p:note.ph){
            bool slow=false;
            if(!p.longitudinal){
                slow=transverse%2==1;
                if(!slow && p.fundamental){++string_index;partial=0;}
                if(!slow)++partial;
                voice_decay(p,slow,midi,string_index);
                // The central string carries more of the aftersound. A
                // balanced triplet would cancel almost completely once
                // the outside strings drift a third of a cycle apart.
                if(slow && strings.size()==3){
                    double sustain=smooth((midi-69.)/9.)*(1-smooth((midi-83.)/11.));
                    double weight=string_index==1?1.09:-.34;
                    if(p.fundamental)weight+=(string_index==1?.21:-.04)*sustain;
                    else weight+=(string_index==1?-.29:.09)*sustain;
                    p.w_out*=1+weight*smooth((midi-54.)/22.);
                }
                // The wound bass fundamental otherwise disappears
                // between the two stages of decay.
                if(slow && p.fundamental)p.w_out*=1+.65*wound_blend(midi);
                ++transverse;
            }
            auto &m=modes[{p.step.real(),p.step.imag()}];
            m.pole=p.step;
            m.lateral=slow;
            // Average the standing wave under a finite strip of felt.
            // A partial with a node under the damper dies more slowly.
            if(!p.longitudinal){
                double x=2*PI*partial*.028/key.L;
                double pos=.142+.011*std::sin(.57*midi);
                double overlap=1.-std::cos(2*PI*partial*pos)*std::sin(x)/x;
                m.damper=(slow?.49:1.)*(.54+.71*overlap);
                // Both planes exchange motion with the bridge. Extend
                // the participating series further on longer bass strings.
                double hz=std::arg(p.step)*FS/(2*PI);
                int limit=slow?12+int(8*bass):22+int(14*bass);
                if(partial<=limit && hz<7200){
                    double roll=1./(1.+std::pow(hz/3800.,2));
                    double rate=(slow?.128:.57)*std::min(p.sigma,slow?1.9:4.)*roll;
                    // Small fixed differences at the terminations of a
                    // unison let its common and differential motions mix.
                    double seat=1.+.065*std::sin(1.23*midi+2.1*string_index+.28*partial);
                    m.port=seat*std::sqrt(rate/(FS*strings.size()))/std::pow(partial,.23);
                    // Subtract the loss of the in-phase motion, leaving
                    // quieter modes more lightly damped between beats.
                    double relief=rate*(slow?2.10:1.09)/std::pow(partial,.46);
                    relief+=wound_blend(midi)*(slow?.076:.182)*roll;
                    relief+=smooth((midi-64.)/9.)*(slow?.16:.26)*roll;
                    m.relief=std::min(.78*p.sigma,relief);
                }
            }else{
                // Keep the longitudinal sum tones from filling the
                // strike-point notch with the doubled fourth partial.
                double f=std::arg(p.step)*FS/(2*PI);
                p.w_out*=1.-.84*wound_blend(midi)*smooth((f/key.f0-2.)/4.);
                m.damper=1.5;
            }
            C z=p.z*p.w_out;
            m.impulse[l]+=z/std::pow(m.pole,note.coff);
            m.importance=std::max(m.importance,std::abs(z)/velocity/std::sqrt(.8+p.sigma));
            for(int i=note.coff;i<head;i++,z*=m.pole)
                a[i]+=z.real()*(p.longitudinal?longitudinal_onset(i-note.coff):1.);
        }
        // Short prompt component radiated at impact. Let it die inside
        // the residual window so the tail retains its natural beating.
        double prompt=.045+.15*smooth((midi-65.)/13.)+.17*hard;
        for(int i=0;i<head;i++)
            a[i]*=1+prompt*std::exp(-i/410.)*smooth((head-i)/320.);
    }
    auto &ranked=bank.modes;
    for(auto &entry:modes) ranked.push_back(entry.second);
    std::sort(ranked.begin(),ranked.end(),[](auto &a,auto &b){return a.importance>b.importance;});
    ranked.resize(std::min<int>(limit,ranked.size()));
    // The first SIMD groups also feed the horizontal bridge response.
    // Leave up to three faint modes in the main output to align groups.
    auto split=std::stable_partition(ranked.begin(),ranked.end(),[](auto &m){return m.lateral;});
    bank.lateral=int(split-ranked.begin())/4*4;

    // Pack the coupled modes together within each radiation path.
    auto coupled=[](auto &m){return m.port>0;};
    auto boundary=ranked.begin()+bank.lateral;
    std::stable_partition(ranked.begin(),boundary,coupled);
    std::stable_partition(boundary,ranked.end(),coupled);

    // Cross terms let the live interpolator compensate phase cancellation
    // using the energy of the first 160 ms, with no runtime analysis.
    constexpr int window=7040;
    double previous[window]{};
    for(int l=0;l<layers;l++){
        double signal[window]{}, lateral[window]{};
        // Cancel the backwards-extrapolated oscillators during contact.
        // This aligns every velocity to key-down, even for long bass strikes.
        auto a=transient[l];
        for(auto &m:ranked){
            C z=m.impulse[l];
            bool horizontal=&m-ranked.data()<bank.lateral;
            for(int i=0;i<window;i++,z*=m.pole){
                signal[i]+=z.real();
                if(horizontal)lateral[i]+=z.real();
                if(i<head)a[i]-=z.real();
            }
        }
        for(int i=0;i<lateral_head;i++){
            bank.ramp[l][i]=(smooth(double(i)/lateral_head)-1)*lateral[i];
            lateral[i]+=bank.ramp[l][i];
        }
        for(int i=0;i<head;i++){
            double residual=a[i]*std::min(1.,(head-i)/180.);
            bank.residual[l][i]=residual;
            signal[i]+=residual;
        }
        double power=0, cross=0;
        for(int i=0;i<window;i++){
            cross+=previous[i]*signal[i];
            power+=signal[i]*signal[i];
            previous[i]=signal[i];
        }
        bank.rms[l]=std::sqrt(power);
        bank.cross[l]=cross;
        if(l==4 || l==7 || l==10)
            bank.level+=radiated_level(midi,signal,lateral,window,L,R)/3;
    }
}
// Two cascaded Butterworth sections form each side of a fourth-order
// crossover. At low frequencies give the board a prompt, coherent piston
// component. Retain the sparse low modes underneath it for body colour.
struct Section {
    double a, b, c, d, z1=0, z2=0;
    Section(double f, bool high){
        double k=std::tan(PI*f/FS);
        double g=1/(1+std::sqrt(2.)*k+k*k);
        a=(high?1.:k*k)*g;
        b=2*(k*k-1)*g;
        c=(1-std::sqrt(2.)*k+k*k)*g;
        d=(high?-2:2)*a;
    }
    double filter(double x){
        double y=x*a+z1;
        z1=d*x-b*y+z2;
        z2=a*x-c*y;
        return y;
    }
};
void bass_plate(std::vector<double> &ir,int region,int channel){
    Section top(64,true), lp1(148,false),lp2(148,false),hp1(148,true),hp2(148,true);
    double position=region/1.5-1;
    int start=24+int(position*(channel?-8:8));
    double gain=2.48*(1+(channel?.12:-.12)*position);
    for(int i=0;i<16384;i++){
        double direct=lp2.filter(lp1.filter(top.filter(i==start?gain:0)));
        double detail=hp2.filter(hp1.filter(ir[i]));
        ir[i]=direct+detail+.08*ir[i];
    }
}
// Smooth, bounded spectral trim from the auditory-band fit. Log
// interpolation keeps the widths proportional to centre frequency.
double board_trim(double f){
    constexpr double hz[]={55,95,155,240,375,600,970,1550,2500,4000,6500};
    constexpr double db[]={-1.32,-.43,.13,.47,.60,.43,.22,.14,-.06,-.26,-.25};
    if(f<=hz[0])return db[0];
    for(int i=1;i<11;i++)if(f<hz[i]){
        double t=std::log(f/hz[i-1])/std::log(hz[i]/hz[i-1]);
        return db[i-1]+(db[i]-db[i-1])*t;
    }
    return db[10];
}
// The microphones see different direct and reflected paths around the
// lid. Model the phase of the first returns without imposing their comb
// notches on the radiated power. Work on the board responses only.
void microphones(std::vector<double>& left,std::vector<double>& right,int region){
    constexpr int n=32768;
    std::vector<C> l(n),r(n);
    std::copy_n(left.begin(),16384,l.begin());
    std::copy_n(right.begin(),16384,r.begin());
    fft(l,false); fft(r,false);
    for(int k=0;k<=n/2;k++){
        double f=k*FS/n,w=2*PI*f;
        double width=(1.-std::exp(-std::pow(f/435.,2)))*smooth((19000.-f)/3000.);
        double treble=smooth((f-950.)/450.);
        // Path differences depend on the position along the bridge.
        double pos=(region==4?-.65:(region-1.5)/3.)*(1.-.90*treble);
        double phase=1.25*std::sin(w*(.000515+.000046*pos))
                    +1.00*std::sin(w*(.00154-.000070*pos));
        // Keep the first energy causal even on the shorter path.
        C a=l[k]*std::polar(1.,-w*.0029+width*phase);
        C b=r[k]*std::polar(1.,-w*.0029-width*phase);
        C mid=.5*(a+b),side=.5*(a-b);
        // Limit cancellation on mono playback. Restore the original
        // stereo power after reducing excessive side energy.
        double power=std::norm(mid)+std::norm(side);
        double ratio=std::abs(side)/(std::abs(mid)+1e-10);
        side/=std::pow(1.+std::pow(ratio/(1.18-.19*treble),6),1./6);
        double gain=std::min(3.,std::sqrt(power/(std::norm(mid)+std::norm(side)+1e-20)));
        gain*=std::pow(10.,.72*board_trim(f)/20.);
        l[k]=gain*(mid+side);
        r[k]=gain*(mid-side);
        if(k && k<n/2){l[n-k]=std::conj(l[k]);r[n-k]=std::conj(r[k]);}
    }
    fft(l,true);fft(r,true);
    for(int i=0;i<16384;i++){
        left[i]=l[i].real();right[i]=r[i].real();
    }
}
// Two oscillatory shapes along the bridge plus broader bending and
// rocking motion. Use the same basis for string and plate projections.
std::array<double,4> bridge_shape(int k){
    double a=.252*k+.35*std::sin(k*.071), x=2.*k/87.-1.;
    double norm=std::sqrt(1.+.25*.25+.55*.55*x*x);
    return {std::cos(a)/norm,std::sin(a)/norm,.25/norm,.55*x/norm};
}

void compile_plate(){
    // Simply supported orthotropic plate approximation. Different
    // bending stiffnesses along and across the grain. Keep the lowest
    // modes, including the two orientations of each non-square shape.
    struct Shape { double hz; int m,n; };
    std::vector<Shape> modes;
    for(int m=1;m<=24;m++)for(int n=1;n<=32;n++){
        double a=19.*m*m,b=7.4*n*n;
        double f=41.+std::sqrt(a*a+1.26*a*b+b*b);
        modes.push_back({f,m,n});
    }
    std::sort(modes.begin(),modes.end(),[](Shape a,Shape b){return a.hz<b.hz;});
    for(int j=0;j<192;j++){
        double f=modes[j].hz; int m=modes[j].m,n=modes[j].n;
        auto shape=[&](double x,double y){return std::sin(PI*m*x)*std::sin(PI*n*y);};
        std::array<double,4> overlap{};
        for(int k=0;k<88;k++){
            double t=k/87.;
            double y=.29+.48*t+.09*std::sin(PI*t);
            double v=shape(.13+.74*t,y);
            auto b=bridge_shape(k);
            for(int i=0;i<4;i++)overlap[i]+=v*b[i]/88;
        }
        double loss=.80+PI*f*(.016+.009*std::pow(std::sin(1.27*m+2.23*n),2));
        C pole=std::polar(std::exp(-loss/FS),2*PI*f/FS);
        emit(pole.real());emit(pole.imag());
        double norm=.009;
        for(double q:overlap)norm+=q*q;
        for(double q:overlap)emit(q*std::sqrt(loss/FS*1.15/norm)*std::pow(1.+f/600.,-.54));
        // Two finite microphone footprints. High spatial orders
        // cancel over the aperture. Low modes radiate more coherently.
        for(double x:{.38,.62}){
            double mid=shape(.50,.46);
            double mic=shape(x,.52);
            double width=.72*smooth((f-130.)/460.);
            emit(4.*((1-width)*mid+width*mic)*std::exp(-.002*(m*m+n*n)));
        }
    }
}
int main(){
    std::vector<std::vector<double>> L,R;
    Voicing v;
    v.soundboard.spread=.43;
    v.soundboard.phase_spread=.50;
    v.soundboard.position_depth=.68;
    v.soundboard.bass_corner_hz=55;
    v.soundboard.treble_corner_hz=5850;
    v.soundboard.ripple_fraction=.13;
    v.soundboard.decay_scale=1.24;
    piano::make_soundboard_regions(L,R,0xb0a4d5ef8ULL,v);
    // A short, dispersive reflection from the lid. Send it to opposite
    // sides of the microphone pair. The bass stays near the centre and
    // on mono playback the reflected path cancels exactly.
    for(int r=0;r<4;r++){
        double low=0, delay[4][53]{};
        constexpr int lengths[]={11,23,37,53};
        constexpr double gains[]={.63,-.45,.47,-.32};
        for(size_t i=0;i<L[r].size();i++){
            double mid=.5*(L[r][i]+R[r][i]);
            double side=.5*(L[r][i]-R[r][i]);
            low+=.085*(mid-low);
            double reflected=mid-low;
            for(int j=0;j<4;j++){
                double &z=delay[j][i%lengths[j]];
                double y=z-gains[j]*reflected;
                z=reflected+gains[j]*y;
                reflected=y;
            }
            // Short treble strings already radiate very directionally.
            // Reduce the reflection near that end of the bridge to
            // prevent destructive interference at either microphone.
            side=side*(1.22-.40*smooth(r-2.))+(.57-.36*smooth(r-1.8))*reflected;
            L[r][i]=mid+side;
            R[r][i]=mid-side;
        }
        bass_plate(L[r],r,0);
        bass_plate(R[r],r,1);
    }
    // A second pattern of board modes radiates the lateral motion.
    // Use a broader image and remove part of the common response.
    L.emplace_back(); R.emplace_back();
    v.soundboard.phase_spread=.74;
    v.soundboard.bass_corner_hz=168;
    v.soundboard.decay_scale=1.68;
    piano::detail::make_soundboard_ir(L[4],R[4],0x843be031ULL,v.soundboard);
    for(auto *side:{&L,&R})for(int i=0;i<16384;i++)
        (*side)[4][i]=.76*(*side)[4][i]-.075*((*side)[1][i]+(*side)[2][i]);
    for(int r=0;r<5;r++)microphones(L[r],R[r],r);
    for(int r=0;r<5;r++) for(auto *ch:{&L[r],&R[r]})
        for(int i=0;i<16384;i++) emit((*ch)[i]*std::min(1.,(16384-i)/2048.));
    emit(4); // Bank layout version
    compile_plate();
    std::vector<StrikeBank> bank(88);
    for(int i=0;i<88;i++)compile_key(i+21,bank[i],L,R);
    for(auto &key:bank)for(auto z:key.receiver){
        emit(z.real()); emit(z.imag());
    }
    for(int i=0;i<88;i++){
        // Balance abrupt changes against neighbouring keys, leaving the
        // overall register contour and each key's dynamic range intact.
        double average=0;
        for(int d=-4;d<=4;d++)average+=bank[std::clamp(i+d,0,87)].level/9;
        double db=std::clamp(.77*(average-bank[i].level),-2.8,2.8);
        for(double q:bridge_shape(i))emit(q);
        bank[i].write(std::pow(10.,db/20));
    }
}
