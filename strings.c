// Four complex oscillators per SIMD lane group. Fixed 44100 Hz.
typedef float Vec __attribute__((vector_size(16)));
typedef struct { Vec x,y,c,s; } Modes;
enum { HEAD=1102, RISE=256, BLOCK=128, LIMIT=160, KEYS=88 };
enum { PLATE=48 };
typedef struct { Modes m; Vec port, drag; } Coupled;
typedef struct {
    Modes groups[LIMIT/4], after;
    Vec port[LIMIT/4], feltLoss[LIMIT/4], duplex[LIMIT/4];
    float local, compliance, projection;
    int hasDuplex;
    int first, split, end;
    int source[LIMIT/4];
    float velocity, brush, wood, felt, frame, friction;
    int returnAge, strikeAge;
    unsigned noise;
    int count, lateral, held, caught, active;
    float *layers, residual[HEAD], rise[RISE], force[BLOCK];
    float contact, loss, pan, stretch, charging;
    Vec shape;
    int region;
} Key;
static Key keys[KEYS];
// The first 192 modes are the bridge load. Each block packs participating
// wire modes beside them for a single SIMD sweep per sample.
static Coupled network[PLATE+KEYS*LIMIT/4];
static Vec platePort[PLATE][4], mic[PLATE][2];
static Key *participants[KEYS];
static float bank[2000000], bus[7][BLOCK];
static int cursor, start, latch;
static float pedal, rail, movement, pedalFelt, pedalFrame;
static unsigned pedalNoise=4343;
float *data(void){return bank;}
float *output(void){return bus[0];}

void init(void){
    float *p=bank;
    for(int i=0;i<PLATE*4;i++){
        Coupled *a=network+i/4;
        a->drag[i%4]=1;
        a->m.c[i%4]=*p++;
        a->m.s[i%4]=*p++;
        for(int j=0;j<4;j++)platePort[i/4][j][i%4]=*p++;
        for(int j=0;j<2;j++)mic[i/4][j][i%4]=*p++;
    }
    for(int k=0;k<KEYS;k++)for(int i=0;i<4;i++){
        float c=*p++,s=*p++;
        float r=.999964f-.00027f*s;
        keys[k].after.c[i]=r*c;
        keys[k].after.s[i]=r*s;
    }
    for(int k=0;k<KEYS;k++){
        Key *a=keys+k;
        for(int j=0;j<4;j++)a->shape[j]=*p++;
        a->count=(int)*p++;
        a->lateral=(int)*p++/4;
        for(int i=0;i<a->count;i++){
            a->groups[i/4].c[i%4]=*p++;
            a->groups[i/4].s[i%4]=*p++;
            a->feltLoss[i/4][i%4]=*p++;
            a->port[i/4][i%4]=*p++;
            if(a->feltLoss[i/4][i%4]==0 && a->port[i/4][i%4]>0){
                a->duplex[i/4][i%4]=a->port[i/4][i%4];
                a->hasDuplex=1;
            }
        }
        a->layers=p;
        p+=13*(HEAD+RISE+2*a->count+2);
        // The shorter treble dampers contact a narrower length of wire.
        // Ease the initial loss above C4, preserving a pitched shoulder
        // between the key return and the quieter aftersound.
        float treble=__builtin_fminf(1.f,__builtin_fmaxf(0.f,(k-37)/17.f));
        a->loss=(.00046f+.000006f*k)*(1.f-.26f*treble);
        // Local loading at a unison termination is in addition to
        // the four shared bridge shapes. Single wires have no siblings.
        a->local=k<10?0.f:k<25?.065f:.125f;
        a->contact=k<69;
        a->noise=7717+k;
        a->returnAge=2048;
        a->strikeAge=4096;
        float position=3.f*k/87;
        a->region=position>=3?2:(int)position;
        a->pan=position-a->region;
    }
}
void sustain(float value){pedal=value;}
void sostenuto(int down){
    if(latch==down)return;
    latch=down;
    for(int k=0;k<KEYS;k++) keys[k].caught=down&&keys[k].held;
}
void note(int midi,float velocity){
    if(midi<21||midi>108)return;
    Key *a=keys+midi-21;
    if(velocity==0 && a->held>0)a->returnAge=0;
    // A negative velocity lifts the damper without striking the strings.
    a->held=velocity<0?-1:velocity>0;
    if(velocity<=0)return;
    a->velocity=velocity;
    a->strikeAge=0;
    a->charging=0;
    // Extra tension at a strong strike falls away as the initial
    // transverse excursion decays. Apply it to the existing motion too.
    a->stretch=.0026f*velocity*velocity/(1.f+.016f*(midi-21));
    float v=velocity*13;
    int layer=v>=13?11:v<1?0:(int)v-1;
    float right=v<1?0:v-layer-1, left=v<1?v:1-right;
    int stride=HEAD+RISE+2*a->count+2;
    float *p=a->layers+layer*stride,*q=p+stride;
    float l=left*p[stride-2],r=right*q[stride-2];
    float rms=__builtin_sqrtf(l*l+r*r+2*left*right*q[stride-1]);
    float makeup=__builtin_fminf(1.5f,(l+r)/(rms+1e-12f));
    left*=makeup;
    right*=makeup;
    for(int i=0;i<a->count;i++){
        Modes *m=a->groups+i/4;
        m->x[i%4]+=left*(*p++)+right*(*q++);
        m->y[i%4]+=left*(*p++)+right*(*q++);
    }
    for(int i=0;i<HEAD;i++)a->residual[(cursor+i)%HEAD]+=left*p[i]+right*q[i];
    for(int i=0;i<RISE;i++)a->rise[(start+i)%RISE]+=left*p[HEAD+i]+right*q[HEAD+i];
    a->active=1;
    a->contact=0;
}
static float sum(Vec x){return (x[0]+x[1])+(x[2]+x[3]);}
static void route(Key *a,int i,float f){
    bus[a->region][i]+=f*(1-a->pan);
    bus[a->region+1][i]+=f*a->pan;
}
static float random_sample(unsigned *seed){
    *seed=1664525u*(*seed)+1013904223u;
    return (int)*seed*(1.f/2147483648.f);
}
// Squared modal norm, for testing energy transfer independently of the
// output microphones. MIDI 0 selects the dynamic soundboard.
float energy(int midi){
    Vec e={0};
    if(midi && (midi<21 || midi>108))return 0;
    int count=midi?(keys[midi-21].count+3)/4:PLATE;
    for(int i=0;i<count;i++){
        Modes *m=midi?&keys[midi-21].groups[i]:&network[i].m;
        e+=m->x*m->x+m->y*m->y;
    }
    return sum(e);
}
// Four spatial modes of the bridge. The columns of G contain each
// wire's participation in these modes. Solve the 4x4 system once per
// block, then apply the reciprocal scattering step at every sample.
// F = 2 (I + G^T G)^-1 G^T x, x' = x - G F
// The combined squared norm drops by exactly dot(F,F) before free decay.
// The dynamic plate modes make the effective load frequency dependent.
static Vec exchange(int j,float force,Vec *next){
    Coupled *a=network+j;
    Modes *m=&a->m;
    Vec x=m->x-a->port*force, y=m->y*a->drag;
    m->x=x*m->c-y*m->s;
    m->y=y*m->c+x*m->s;
    *next+=m->x*a->port;
    return x;
}
static void bridge(int n,int count,const float *railForce){
    Vec gram[4]={{1,0,0,0},{0,1,0,0},{0,0,1,0},{0,0,0,1}};
    Vec inverse[4]={{2,0,0,0},{0,2,0,0},{0,0,2,0},{0,0,0,2}};
    Vec projection={0};
    for(int j=0;j<PLATE;j++){
        Vec *p=platePort[j];
        for(int a=0;a<4;a++){
            projection[a]+=sum(network[j].m.x*p[a]);
            for(int b=0;b<4;b++)gram[a][b]+=sum(p[a]*p[b]);
        }
    }
    for(int k=0;k<count;k++){
        Key *a=participants[k];
        Vec weight={0},motions={0};
        for(int j=a->first;j<a->end;j++){
            Coupled *b=network+j;
            weight+=b->port*b->port;
            motions+=b->m.x*b->port;
        }
        // Eliminate one local scattering port per key analytically.
        // Its column is sqrt(local)*g on that key and zero elsewhere.
        // The Schur complement preserves the passive 4x4 solve.
        a->compliance=1.f/(1.f+a->local*sum(weight));
        a->projection=sum(motions)*a->compliance;
        Vec g=a->shape*(sum(weight)*a->compliance);
        for(int i=0;i<4;i++)gram[i]+=g*a->shape[i];
        projection+=a->shape*a->projection;
    }
    // Positive definite with eigenvalues >= 1. Eliminate once for
    // each block of constant damper and wire participation.
    for(int j=0;j<4;j++){
        float pivot=gram[j][j];
        inverse[j]/=pivot;
        gram[j]/=pivot;
        for(int k=0;k<4;k++)if(k!=j){
            float q=gram[k][j];
            gram[k]-=gram[j]*q;
            inverse[k]-=inverse[j]*q;
        }
    }
    for(int i=0;i<n;i++){
        Vec impulse={0};
        for(int k=0;k<4;k++)impulse+=inverse[k]*projection[k];
        impulse+=.0014142f*railForce[i];
        Vec outL={0},outR={0},nextPlate[4]={{0}};
        for(int j=0;j<PLATE;j++){
            Vec *p=platePort[j];
            Modes *m=&network[j].m;
            Vec kick=p[0]*impulse[0]+p[1]*impulse[1]+p[2]*impulse[2]+p[3]*impulse[3];
            Vec x=m->x-kick,y=m->y;
            m->x=x*m->c-y*m->s;
            m->y=y*m->c+x*m->s;
            for(int k=0;k<4;k++)nextPlate[k]+=m->x*p[k];
            outL+=x*mic[j][0];
            outR+=x*mic[j][1];
        }
        for(int k=0;k<4;k++)projection[k]=sum(nextPlate[k]);
        bus[5][i]=sum(outL);
        bus[6][i]=sum(outR);
        for(int k=0;k<count;k++){
            Key *a=participants[k];
            Vec h={0},f={0},next={0};
            float force=sum(impulse*a->shape)*a->compliance+2.f*a->local*a->projection;
            int j=a->first;
            for(;j<a->split;j++)h+=exchange(j,force,&next);
            for(;j<a->end;j++)f+=exchange(j,force,&next);
            a->projection=sum(next)*a->compliance;
            projection+=a->shape*a->projection;
            float lateral=sum(h),direct=lateral+sum(f);
            a->force[i]+=direct;
            bus[4][i]+=lateral;
            route(a,i,direct);
        }
    }
    for(int k=0;k<count;k++){
        Key *a=participants[k];
        for(int j=a->first;j<a->end;j++){
            Modes *m=a->groups+a->source[j-a->first];
            m->x=network[j].m.x;
            m->y=network[j].m.y;
        }
    }
}

void render(int n){
    float railForce[BLOCK]={0};
    int count=0,used=PLATE;
    for(int r=0;r<7;r++)for(int i=0;i<n;i++)bus[r][i]=0;
    // The common damper rail moves smoothly even with a switch pedal.
    // Its speed excites a brief low rustle in the case and open strings.
    if(rail!=pedal || movement>1e-5f){
        for(int i=0;i<n;i++){
            float delta=pedal-rail;
            rail+=.0012f*delta;
            movement+=.00065f*(__builtin_fabsf(delta)-movement);
            pedalFelt+=.041f*(random_sample(&pedalNoise)-pedalFelt);
            pedalFrame+=.014f*(pedalFelt-pedalFrame);
            float impulse=movement*(11.f*pedalFrame+1.5f*pedalFelt);
            railForce[i]=impulse;
            bus[1][i]=bus[2][i]=.5f*impulse;
        }
        if(__builtin_fabsf(pedal-rail)<.00005f)rail=pedal;
    }
    for(int k=0;k<KEYS;k++){
        Key *a=keys+k;
        // Free travel at each end of CC64. A partial lift can clear
        // the strings even when the pedal hasn't reached the floor.
        float closed=k>=69||a->held||a->caught?0:
                     __builtin_fmaxf(0,__builtin_fminf(1,(.70f-pedal)*1.9f));
        closed*=closed;
        // Bass dampers take longer to seat. Felt pressure increases
        // nonlinearly once the surface meets the vibrating wire.
        float ramp=n/(closed>a->contact?2210.f-6.f*k:1240.f);
        a->contact+=__builtin_fmaxf(-ramp,__builtin_fminf(ramp,closed-a->contact));
        float open=1-a->contact;
        if(!a->active && open<=0 && !a->hasDuplex)continue;
        a->first=a->split=used;
        // A briefly open string transfers less energy into the late
        // response than one held through the whole decay.
        a->charging+=(1-a->charging)*(1-a->contact)*(n/6800.f);
        Vec tmp[BLOCK]={0}, lateral[BLOCK]={0};
        float loss=a->loss*a->contact*(.55f+.45f*a->contact);
        float stretch=a->stretch;
        a->stretch*=1-n*(1.f/4500.f);
        int alive=0;
        for(int j=0;j<(a->count+3)/4;j++){
            Modes *m=a->groups+j;
            Vec x=m->x,y=m->y;
            if(j==a->lateral)a->split=used;
            // As the felt seats, displacement can still travel through
            // the bridge. Drag acts independently on the velocity.
            float clearance=open*(1.f+.58f*a->contact);
            Vec ports=a->port[j]*clearance+a->duplex[j]*(1.f-clearance);
            int connected=sum(ports)>0;
            if(!connected && sum(x*x+y*y)<1e-11f)continue;
            // Felt opposes velocity. Apply drag to the velocity
            // quadrature only, leaving instantaneous displacement intact.
            Vec drag=1.f-2.f*loss*a->feltLoss[j];
            // Second-order rotation, preserving the modal radius.
            Vec shift=m->s*stretch;
            Vec radius=1.f-.5f*shift*shift;
            Vec c=m->c*radius-m->s*shift,s=m->s*radius+m->c*shift;
            alive=1;
            if(connected){
                a->source[used-a->first]=j;
                Coupled *b=network+used++;
                b->m=(Modes){x,y,c,s};
                b->port=ports;
                b->drag=drag;
                continue;
            }
            Vec *dst=j<a->lateral?lateral:tmp;
            for(int i=0;i<n;i++){
                dst[i]+=x;
                y*=drag;
                Vec t=x*c-y*s;
                y=y*c+x*s;
                x=t;
            }
            m->x=x;m->y=y;
        }
        a->end=used;
        if(a->lateral*4==a->count)a->split=used;
        if(used!=a->first)participants[count++]=a;
        for(int i=0;i<n;i++){
            int pos=(cursor+i)%HEAD;
            float h=sum(lateral[i]);
            int idx=(start+i)%RISE;
            bus[4][i]+=h+a->rise[idx];
            a->rise[idx]=0;
            float f=sum(tmp[i])+h+a->residual[pos];
            a->residual[pos]=0;
            a->force[i]=f;
            route(a,i,f);
        }
        a->active=alive;
    }
    bridge(n,count,railForce);
    for(int k=0;k<KEYS;k++){
        Key *a=keys+k;
        // The key bottoms out after escapement. A second, low-passed
        // impact travels through the frame, separate from string motion.
        for(int i=0;i<n && a->strikeAge<4096;i++){
            float t=a->strikeAge++/4096.f;
            float r=random_sample(&a->noise);
            a->felt+=.105f*(r-a->felt);
            a->frame+=.028f*(a->felt-a->frame);
            float env=t*(1-t)*(1-t)*(1-t);
            route(a,i,env*a->velocity*(115.f*a->frame+6.f*a->felt));
        }
        // Felt and the returning key excite a short, filtered knock.
        // This signal goes to the board, never back into the strings.
        for(int i=0;i<n && a->returnAge<2048;i++){
            float t=a->returnAge++/2048.f;
            float r=random_sample(&a->noise);
            a->brush+=.19f*(r-a->brush);
            a->wood+=.05f*(a->brush-a->wood);
            float env=t*(1-t)*(1-t)*(1-t);
            route(a,i,env*(.35f+.65f*a->velocity)*
                  (13.f*a->wood+3.f*a->contact*a->brush));
        }
        // A fraction of the motion intercepted by the damper excites
        // a quieter set of resonances. These ring out independently of
        // re-pedalling. They cannot feed back into the driving strings.
        Modes *tail=&a->after;
        Vec x=tail->x,y=tail->y;
        if((a->active && a->contact>0) || sum(x*x+y*y)>1e-12f){
            float loss=a->contact*a->loss*(.31f+.87f*a->charging);
            Vec drive=(Vec){.18f,.225f,.235f,.22f}*loss;
            for(int i=0;i<n;i++){
                float force=a->force[i];
                Vec t=x*tail->c-y*tail->s+drive*force;
                y=y*tail->c+x*tail->s;
                x=t;
                a->friction+=.055f*(random_sample(&a->noise)-a->friction);
                float brush=.135f*a->contact*__builtin_fabsf(force)*a->friction;
                float ring=sum(x);
                route(a,i,ring+brush);
                bus[4][i]+=.58f*ring;
            }
            tail->x=x;tail->y=y;
        }
    }
    for(int k=0;k<KEYS;k++)for(int i=0;i<n;i++)keys[k].force[i]=0;
    cursor=(cursor+n)%HEAD;
    start=(start+n)%RISE;
}
