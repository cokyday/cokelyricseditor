# Design Specification — Easter Egg Page (`KonamiEasterEgg`)

Dokumen ini mendefinisikan spesifikasi desain visual, tipografi, palet warna, animasi, efek kanvas, serta perilaku interaktif yang digunakan pada halaman/overlay **Easter Egg** agar tampilan dan nuansanya konsisten 100%.

---

## 1. Konsep & Arah Estetika

- **Tema Visual:** *PlayStation Cosmic Silk-Wave & Romantic Arcade Nostalgia*
- **Suasana:** Latar gelap pekat dengan efek aurora/gelombang sutra kosmik yang mengalir pelan, partikel hati (*solid* dan *hollow*) yang melayang halus, kartu *glassmorphism* di tengah layar, dipadukan dengan sentuhan tipografi pixel-JRPG klasik dan aksen warna *rose / pink / amber*.
- **Interaksi & Sensorik:** Terbuka melalui urutan tombol Konami (`↑ ↑ ↓ ↓ ← → ← → B A Select Start`), dilengkapi audio loop otomatis dan getaran kontroler *dual-rumble* selama popup terbuka.

---

## 2. Palet Warna & Token Desain

### Latar & Container
| Elemen | Nilai / Kelas |
| --- | --- |
| Backdrop Fullscreen | `bg-[#040208]/88 backdrop-blur-md` |
| Kartu Modal (`Dialog`) | `bg-zinc-950/75 backdrop-blur-xl` |
| Border Modal | `border border-rose-400/35` |
| Shadow Modal | `shadow-2xl shadow-rose-950/70` |
| Top & Bottom Aura Halo | `from-rose-500/25 via-pink-500/15 to-transparent` & `from-fuchsia-500/15 via-rose-500/10 to-transparent` (`blur-3xl`) |

### Aksen & Gradien Komponen
| Elemen | Nilai / Kelas |
| --- | --- |
| Kotak Ikon Hero (`64×64px`) | `bg-gradient-to-tr from-rose-600 via-pink-500 to-amber-300`, `ring-4 ring-rose-400/20`, glow belakang `bg-rose-500/40 blur-xl` |
| Pill Badge (`Secret Unlocked`) | `bg-rose-950/65 border border-rose-400/30 text-rose-200`, ikon `Sparkles` `text-amber-300` |
| Teks Judul JRPG | `text-white`, shadow: `0 3px 0 #4c0519, 0 0 18px rgba(244, 63, 94, 0.5)` |
| Baris 5 Ikon Hati | Bergantian *solid* (`fill-rose-500 text-rose-500`, `fill-pink-500 text-pink-500`) dan *hollow* (`text-pink-300 stroke-[2]`, `text-rose-300 stroke-[2]`) |
| Tombol `Close` Utama | `bg-gradient-to-r from-rose-600/90 to-pink-600/90 hover:from-rose-500 hover:to-pink-500 border border-rose-400/30 shadow-lg shadow-rose-950/50 text-white` |
| Tombol `X` Pojok Kanan Atas | `bg-zinc-900/85 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 rounded-xl` |

### Palet Kanvas (`PlayStationLoveCanvas`)
- **Radial Cosmic Ambient Glow:**
  - Stop `0.00`: `rgba(225, 29, 72, 0.16)`
  - Stop `0.45`: `rgba(190, 24, 93, 0.08)`
  - Stop `0.80`: `rgba(59, 7, 100, 0.07)`
  - Stop `1.00`: `rgba(0, 0, 0, 0)`
- **3 Lapis Silk Ribbon Waves:**
  1. `y=0.58h`, `rgba(244, 63, 94, 0.045)` ➔ `rgba(236, 72, 153, 0.09)`
  2. `y=0.66h`, `rgba(168, 85, 247, 0.035)` ➔ `rgba(244, 114, 182, 0.07)`
  3. `y=0.74h`, `rgba(251, 113, 133, 0.03)` ➔ `rgba(255, 228, 230, 0.045)`
- **Bokeh Dust Particles (24 butir):** `#ffe4e6` dengan shimmer alfa sinusoidal
- **Heart Particles (46 buah — 50% Solid, 50% Hollow):**
  - `rgba(251, 113, 133, 1)` (glow `rgba(244, 63, 94, 0.55)`)
  - `rgba(244, 114, 182, 1)` (glow `rgba(236, 72, 153, 0.55)`)
  - `rgba(253, 164, 175, 1)` (glow `rgba(251, 113, 133, 0.45)`)
  - `rgba(249, 168, 212, 1)` (glow `rgba(244, 114, 182, 0.45)`)
  - `rgba(232, 121, 249, 1)` (glow `rgba(192, 132, 252, 0.42)`)
  - `rgba(255, 228, 230, 1)` (glow `rgba(253, 164, 175, 0.4)`)

---

## 3. Tipografi

Import Google Fonts yang wajib dimuat di `<head>`:
- `Press Start 2P` — untuk headline pesan rahasia (`.font-jrpg`)
- `JetBrains Mono` — untuk badge, label monospasi, dan tombol controller (`Select` / `Start`)
- `Plus Jakarta Sans` — font utama tombol dan antarmuka

```css
.font-jrpg {
  font-family: 'Press Start 2P', 'JetBrains Mono', monospace;
  letter-spacing: -0.06em;
  word-spacing: -0.22em;
  text-shadow: 0 3px 0 #4c0519, 0 0 18px rgba(244, 63, 94, 0.5);
}
```

| Elemen | Gaya Tipografi |
| --- | --- |
| Badge `Secret Unlocked` | `text-[10px] font-mono font-bold uppercase tracking-widest` |
| Headline (`thank you rio <3`) | `font-jrpg text-base sm:text-xl leading-snug text-white py-0.5` |
| Tombol `Close` | `text-xs font-extrabold tracking-wide` |

---

## 4. Motion & Keyframes CSS

Semua animasi bersifat lembut, organik, dan looping (*ease-in-out*), kecuali animasi masuk modal yang menggunakan kurva *cubic-bezier* cepat-halus:

```css
@keyframes psFloatSlow {
  0%, 100% { transform: translateY(0px) scale(1); }
  50% { transform: translateY(-7px) scale(1.03); }
}

@keyframes psGlowBreathe {
  0%, 100% { opacity: 0.45; transform: scale(0.96); }
  50% { opacity: 0.9; transform: scale(1.08); }
}

@keyframes psModalReveal {
  0% {
    opacity: 0;
    transform: scale(0.94) translateY(10px);
    filter: blur(6px);
  }
  100% {
    opacity: 1;
    transform: scale(1) translateY(0px);
    filter: blur(0px);
  }
}

@keyframes psHeartPulse {
  0%, 100% { transform: scale(1); opacity: 0.78; }
  50% { transform: scale(1.14); opacity: 1; }
}

.animate-ps-float { animation: psFloatSlow 4.2s ease-in-out infinite; }
.animate-ps-glow  { animation: psGlowBreathe 5.4s ease-in-out infinite; }
.animate-ps-modal { animation: psModalReveal 0.7s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.animate-ps-heart { animation: psHeartPulse 3.2s ease-in-out infinite; }
```

---

## 5. Tata Letak & Struktur Komponen

### A. Overlay & Modal (`KonamiEasterEgg`)
- **Wrapper:** `fixed inset-0 z-[100] bg-[#040208]/88 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden`
- **Layer 0 (`z-0`):** `<PlayStationLoveCanvas />` (`fixed inset-0 pointer-events-none`)
- **Layer 1 (`z-10`):** Kartu modal terpusat (`w-full max-w-md rounded-3xl p-8 text-center overflow-hidden animate-ps-modal`)
- **Isi Vertikal (`flex flex-col items-center gap-4`):**
  1. **Hero Icon Container:** `w-16 h-16 rounded-2xl` dengan ikon `Gamepad2` (`w-8 h-8`), animasi `animate-ps-float`, serta aura blur `animate-ps-glow`.
  2. **Status Badge Pill:** `inline-flex items-center gap-1.5 px-3 py-1 rounded-full` menampilkan `Sparkles` + teks `Secret Unlocked`.
  3. **Pesan Utama (`h2`):** `thank you rio <3` menggunakan `.font-jrpg`.
  4. **Barisan 5 Hati Simetris:** Ukuran berurutan `w-3.5` → `w-4` → `w-5` → `w-4` → `w-3.5`, bergantian animasi `.animate-ps-heart` (solid) dan `.animate-ps-float` (hollow).
  5. **Tombol Aksi Penutup:** `mt-2 px-6 py-2.5 rounded-xl` bertuliskan `Close` dengan efek tekan `active:scale-95`.

### B. Kanvas Animasi (`PlayStationLoveCanvas`)
- **Resolusi:** `devicePixelRatio` dibatasi maksimal `2`, responsif terhadap event `resize`.
- **Urutan Render per Frame (`requestAnimationFrame`):**
  1. Gradient radial kosmik yang berdenyut perlahan.
  2. 3 lapis gelombang pita (*ribbon waves*) dari gabungan `sin` dan `cos`.
  3. 24 partikel debu bokeh `#ffe4e6` bergerak ke atas sambil bergoyang horizontal.
  4. 46 partikel hati (kurva Bezier, bergantian terisi penuh & garis luar) melayang ke atas dengan *sway*, *tilt*, *breath*, *shadowBlur* (`12px–14px`), dan *edge fade* di batas atas/bawah layar.

### C. Controller Retro Pemicu (`KonamiVisualController`)
- **Dimensi Kapsul:** `max-w-[300px] px-4 py-3 rounded-[26px]` dengan gradien `from-zinc-900 via-zinc-950 to-black` dan `border-zinc-800/90`.
- **Kiri (D-Pad 3×3):** Tombol kotak `w-6 h-6 rounded-md` (`▲ ◀ ▶ ▼`) dengan poros tengah bulat kecil; menyala `bg-rose-500 scale-90` saat ditekan (fisik maupun klik).
- **Tengah (System Pills):** Tombol `Select` dan `Start` berbentuk pil `rounded-full text-[8px] font-mono uppercase`.
- **Kanan (Face Buttons Diagonal):** Tombol bulat `w-8 h-8 rounded-full` untuk `B` (`translate-y-1.5`, nuansa `rose`) dan `A` (`-translate-y-1.5`, nuansa `pink`).

---

## 6. Perilaku Interaktif, Audio, & Haptik

- **Kombinasi Pemicu:** `up, up, down, down, left, right, left, right, b, a, select, start` (timeout antar-input `8000ms`), mendukung gamepad fisik (Xbox, PlayStation, Nintendo/Switch Pro, DirectInput POV Hat, dan analog stick) maupun klik pada `KonamiVisualController`.
- **Audio Latar:** Preload `<audio>` (`/assets/aistudio/AudioTranscriberA__c227f615.mp3`), `loop = true`, `volume = 0.85`. Diputar otomatis saat modal terbuka (dengan fallback gesture `pointerdown` / `keydown` bila diblokir browser) dan dihentikan + di-reset ke `0` saat ditutup.
- **Gamepad Rumble:** Loop getaran penuh (`strongMagnitude: 1.0`, `weakMagnitude: 1.0`, durasi `1000ms`) setiap `800ms` selama modal terbuka; dihentikan via `reset()` / `pulse(0, 0)` saat modal ditutup.
- **Cara Menutup Modal:** Klik area backdrop, klik tombol `X` atau `Close`, tekan `Escape`, atau tekan tombol `A`/`B` pada gamepad (setelah jeda proteksi `250ms` sejak terbuka).
