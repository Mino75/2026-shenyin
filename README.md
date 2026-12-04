# 🎧 Shenyin — 声音

Shenyin comes from the Chinese word **声音** (*shēngyīn*).

- 声 (*shēng*): sound, voice.
- 音 (*yīn*): sound, tone.
- 声音 (*shēngyīn*): sound.

Shenyin is a Progressive Web App (PWA) for organising, storing and playing audio and video collections directly on your device.

## 🎯 Use cases

- 🎵 Music collections.
- 🎙️ Audio recordings.
- 🎧 Podcasts.
- 📚 Audiobooks.
- 🗣️ Language learning.
- 🎓 Lectures and educational content.
- 💼 Meeting recordings.
- 🎬 Video collections.
- 🎤 Karaoke sessions.
- 📻 Radio recordings.
- 🗃️ Personal audio archives.

## ✨ Features

- 📱 Mobile-first interface.
- 📂 Playlist management.
- 💾 On-device media storage.
- 🔌 Offline media playback.
- 📥 JSON and media file import.
- 📤 JSON playlist export.
- 📊 Import progress tracking.
- 🔀 Random playback.
- 🌐 Proportional language mixing.
- 🔖 Playback position persistence.
- 🎛️ Media Session integration.
- 🔒 Lock-screen playback controls.
- 🚗 Bluetooth playback controls.
- 💡 Screen Wake Lock.
- 🎤 Karaoke integration.
- 📦 Zero external JavaScript dependencies.

## 📂 Playlist management

Each playlist contains an ordered collection of tracks.

Available operations:

- ➕ Create a playlist.
- ✏️ Rename a playlist.
- 📥 Import a playlist.
- 📤 Export a playlist.
- 🗑️ Delete a playlist.
- 📁 Add audio or video files.
- 📋 Copy tracks between playlists.
- ✏️ Rename tracks.
- ⬆️ Move tracks up.
- ⬇️ Move tracks down.
- 🗑️ Remove tracks.
- 🌐 Mix tracks by language.

Each copied track receives its own identifier.

Deleting a track from one playlist does not delete independent copies from other playlists.

## ▶️ Media playback

- ▶️ Play.
- ⏸️ Pause.
- ⏭️ Next track.
- ⏮️ Previous track.
- 🔁 Continuous playback.
- 🔀 Random playback.
- ⏱️ Seek bar.
- 🎬 Video playback.
- 🔖 Resume from the last saved position.

Playback controls are also available through compatible operating systems, Bluetooth devices and lock-screen interfaces.

## 🔀 Playback and shuffle mechanisms

Shenyin implements 3 mechanisms.

| Mechanism | Changes playlist order | Persistent |
|---|---|---|
| Sequential playback | No | — |
| Random playback | No | No |
| Language mixing | Yes | Yes |

### 1️⃣ Sequential playback

Tracks follow the playlist order.

`A → B → C → D → E → A`

Playback returns to the first track after the last track.

### 2️⃣ Random playback

The next track is selected randomly.

`A → D → B → E → B → C`

The current track is excluded when the playlist contains at least 2 tracks.

A track may repeat before every track has been played.

The stored playlist order remains unchanged.

### 3️⃣ Proportional language mixing

The playlist is reorganised according to the writing systems detected in track titles.

The algorithm:

1. 🔍 Analyses track titles.
2. 📂 Creates language categories.
3. 🧮 Calculates category proportions.
4. 🎲 Randomises tracks within each category.
5. 🔀 Interleaves categories.
6. ✅ Validates track occurrences.
7. 💾 Saves the resulting playlist order.

Applications include multilingual music collections, podcasts, audio recordings and language learning materials.

## 🌐 Language classification

Classification uses Unicode regular expressions.

No audio analysis is performed.

| Category | Detection rule | Example |
|---|---|---|
| 🇨🇳 Chinese | Han characters | 中国音乐 |
| 🇯🇵 Japanese | Hiragana or Katakana | 日本の音楽 |
| 🇷🇺 Russian | Cyrillic characters | Русская музыка |
| 🔤 Latin | Latin letters only | La vie en rose |
| 🌍 Other | Remaining writing systems | 한국 음악 |

The Latin category includes:

- 🇫🇷 French.
- 🇬🇧 English.
- 🇪🇸 Spanish.
- 🇲🇬 Malagasy.
- 🇮🇹 Italian.
- 🇵🇹 Portuguese.
- 🇩🇪 German.
- Other languages using the Latin alphabet.

Accented Latin characters are supported.

Numbers, spaces, punctuation and symbols are ignored when checking Latin letters.

### 🧮 Unicode expressions

| Writing system | Regular expression |
|---|---|
| Han | `\p{Script=Han}` |
| Hiragana | `\p{Script=Hiragana}` |
| Katakana | `\p{Script=Katakana}` |
| Cyrillic | `\p{Script=Cyrillic}` |
| Latin | `\p{Script=Latin}` |

Classification priority:

`Japanese > Russian > Chinese > Latin > Other`

A Japanese title containing only Kanji is classified as Chinese.

All Cyrillic titles are classified under Russian.

Classification identifies writing systems, not spoken languages.

- 🤖 0 AI models.
- 📡 0 API calls.
- 🌐 0 network requests for classification.

## 📐 Proportional mixing algorithm

### Definitions

Let:

- N = total number of tracks.
- K = number of categories.
- nᵢ = number of tracks in category i.
- pᵢ = proportion of category i.
- M = number of tracks in the dominant category.

Category proportion:

**pᵢ = nᵢ / N**

Sum of proportions:

**Σ pᵢ = 1**

### 🎲 Randomisation

Each category is shuffled using the Fisher–Yates algorithm.

### ⚖️ Distribution

At each position, the algorithm evaluates:

- Remaining tracks per category.
- Previous track category.
- Expected category representation.
- Actual category representation.
- Random variation.

The selection minimises consecutive same-category transitions.

The remaining selection criteria distribute categories according to their original proportions.

### 📉 Minimum consecutive repetitions

The theoretical minimum for a linear playlist is:

**Rmin = max(0, 2M − N − 1)**

### 📊 Example A

| Category | Tracks | Ratio |
|---|---:|---:|
| 🇨🇳 Chinese | 50 | 50% |
| 🇷🇺 Russian | 20 | 20% |
| 🇯🇵 Japanese | 20 | 20% |
| 🔤 Latin | 10 | 10% |
| Total | 100 | 100% |

N = 100

M = 50

Rmin = max(0, 100 − 100 − 1)

**Rmin = 0**

Possible sequence:

🇨🇳 → 🇷🇺 → 🇨🇳 → 🇯🇵 → 🇨🇳 → 🔤 → 🇨🇳 → 🇷🇺 → 🇨🇳 → 🇯🇵

No consecutive same-category transition is required.

### 📊 Example B

| Category | Tracks | Ratio |
|---|---:|---:|
| 🇨🇳 Chinese | 70 | 70% |
| 🇷🇺 Russian | 10 | 10% |
| 🇯🇵 Japanese | 10 | 10% |
| 🔤 Latin | 10 | 10% |
| Total | 100 | 100% |

N = 100

M = 70

Rmin = max(0, 140 − 100 − 1)

**Rmin = 39**

39 consecutive same-category transitions cannot be avoided.

### ⚡ Algorithm complexity

| Operation | Complexity |
|---|---|
| Track classification | O(N), excluding title length |
| Fisher–Yates shuffle | O(N) |
| Category mixing | O(N × K²) |
| Track validation | O(N) |

K = 5.

Since K is constant:

**O(N × K²) = O(N)**

### 💾 Storage impact

Each language mixing operation requires:

- 1 playlist database write.
- 0 audio Blob writes.
- 0 media conversions.
- 0 additional persistent media bytes.

The original track identifiers are preserved.

The resulting order replaces the previous playlist order.

Disable random playback to follow this order.

## 🗄️ Storage architecture

Shenyin uses IndexedDB.

Database:

`offline_playlist_player`

Schema version:

`1`

Object stores:

| Store | Content |
|---|---|
| `playlists` | Playlist metadata and track order |
| `tracks` | Track metadata and binary media |

### 📂 Playlist structure

```javascript
{
  id,
  name,
  trackIds,
  createdAt,
  updatedAt
}
```

### 🎵 Track structure

```javascript
{
  id,
  title,
  blob,
  mime,
  createdAt,
  updatedAt
}
```

### 🔗 Data relationship

`Playlist → Track IDs → Track records → Blobs`

The `trackIds` array determines the playlist order.

Reordering tracks does not rewrite their media content.

Track records remain independent across playlists.

Application-level media deduplication is not implemented.

## 💾 Binary media storage

Media files are stored as Blob objects.

Base64 is used for JSON import and export.

### 📉 Storage comparison

| Binary media | Base64 | Blob |
|---:|---:|---:|
| 10 MB | 13.33 MB | 10 MB |
| 100 MB | 133.33 MB | 100 MB |
| 500 MB | 666.67 MB | 500 MB |
| 1 GB | 1.33 GB | 1 GB |

Base64 size:

**B64 = 4 × ceil(B / 3)**

Where B is the original binary size in bytes.

Base64 encoding adds approximately 33.33% to the original payload size.

Converting Base64 back to binary reduces the encoded payload size by approximately 25%.

Browser storage overhead is excluded.

- 🎵 0 audio transcoding.
- 🎬 0 video transcoding.
- 🎚️ 0 bitrate reduction.
- 📦 0 codec modification.
- ✅ Original media bytes preserved.

## 🔄 Automatic storage migration

The application checks existing track records at startup.

Migration sequence:

1. 🔒 Lock the interface.
2. 🗄️ Open IndexedDB.
3. 🔍 Detect legacy Base64 records.
4. 🔄 Convert Base64 to Blob.
5. ✅ Validate redundant media representations.
6. 💾 Commit each migrated track.
7. 📂 Load playlists.
8. 🔖 Restore playback state.
9. 🔓 Unlock the interface.

Existing Blob records remain unchanged.

Recognised legacy fields:

- `blob`
- `data`
- `base64`
- `audioBase64`

Each migration uses an IndexedDB transaction.

Interrupted migrations can resume at the next startup.

Migration errors are reported before application access is enabled.

## 📥 Importing media

Two import actions are available.

### 📂 Import playlist

- Select a JSON playlist file.
- Create a playlist.
- Import its tracks.
- Preserve the track order.

### 📁 Add media

- Select an existing playlist.
- Select one or multiple files.
- Append their tracks to the playlist.

### 🎵 Recognised audio extensions

`MP3`, `AAC`, `M4A`, `WAV`, `FLAC`, `OGG`, `OPUS`

### 🎬 Recognised video extensions

`MP4`, `M4V`, `WEBM`, `MOV`, `AVI`, `MKV`, `3GP`, `OGV`

### 📄 Playlist format

`JSON`

Playback depends on the codecs supported by the browser.

## 📊 Import progress

Files are processed sequentially.

The interface displays the current file, processing phase and progress.

| Phase | Progress per JSON file |
|---|---:|
| 📖 File reading | 0–20% |
| 🔍 JSON parsing and validation | 20–25% |
| 🔄 Base64 conversion | 25–80% |
| 💾 Database writing | 80–99% |
| ✅ Transaction completion | 100% |

5% of overall progress is reserved for interface updates.

Base64 decoding uses 256 KiB chunks.

Progress represents processing stages, not remaining time.

## 🛡️ Import error management

Reported errors include:

- ❌ Invalid JSON.
- ❌ Unsupported JSON version.
- ❌ Invalid Base64 data.
- ❌ Missing track data.
- ❌ Missing destination playlist.
- ❌ Storage quota exceeded.
- ❌ IndexedDB transaction failure.

Each file import uses a transaction.

If a transaction fails, its database writes are rolled back.

Previously committed imports remain stored.

The final report includes:

- ✅ Imported tracks.
- 📂 Successful files.
- ❌ Failed files.
- ⏭️ Skipped files.

## 📤 Exporting playlists

Playlists are exported as JSON.

Binary media is converted to Base64 during export.

JSON format version:

`1`

### 📄 JSON structure

```json
{
  "version": 1,
  "playlist": {
    "name": "My recordings",
    "createdAt": 1760000000000
  },
  "tracks": [
    {
      "title": "Podcast - Episode 01",
      "mime": "audio/mpeg",
      "data": "BASE64_AUDIO_CONTENT"
    }
  ]
}
```

The `data` field contains the Base64 representation of the media.

The `tracks` array preserves the playlist order.

Exported files can be imported again.

The exchange format remains independent of the internal storage representation.

Applications:

- 💾 Playlist backups.
- 📲 Device transfers.
- 📤 Collection sharing.
- 🗃️ Audio archives.
- 🔄 Playlist restoration.

## 🔖 Playback persistence

The application stores playback state in LocalStorage.

Storage key:

`offline_player_last_state`

Stored information:

- 📂 Selected playlist ID.
- 🎵 Selected track ID.
- ⏱️ Playback position.
- 📜 Scroll position.

The application restores the selected playlist and track at startup.

Playback resumes from the saved position when supported by the browser.

## 🎛️ Media Session integration

The Media Session API connects playback to operating system controls.

Depending on browser and device support:

- 🔒 Lock-screen controls.
- 🔔 Notification controls.
- 🎧 Headphone controls.
- 🚗 Vehicle controls.
- 📡 Bluetooth controls.
- ⏱️ Position state.
- 🎵 Track metadata.

The Screen Wake Lock API requests screen activity during playback.

## 🎤 Karaoke integration

Shenyin integrates with:

[https://karaoke.hongkoala.com](https://karaoke.hongkoala.com)

Communication uses an iframe and the `postMessage` API.

### 📡 Outgoing events

- `karaoke-track-change`
- `karaoke-playback-state`

Transmitted information:

- Track ID.
- Track title.
- Duration.
- Current playback position.
- Playback state.

Synchronization interval:

**1,500 ms**

### 🎮 Incoming commands

- `play`
- `next`
- `previous`
- `prev`
- `random`
- `shuffle`

Commands are accepted from the authorised Karaoke iframe.

## 📱 Progressive Web App

- 📲 Installation through compatible browsers.
- 🖥️ Responsive interface.
- 💾 On-device media storage.
- 🔌 Offline playback of stored media.
- 🎛️ Fixed bottom playback controls.
- 📐 Support for mobile screen safe areas.

Layout breakpoints:

| Screen width | Layout |
|---|---|
| Below 700 px | 1 column |
| From 700 px | 2 columns |
| From 980 px | 2 columns, 320 px playlist panel |

Offline application access depends on the deployed cache and service worker configuration.

## 🔐 Data and privacy

Media files are stored in the browser.

Media processing is performed on the device.

No remote audio storage service is required.

No account is required by the player.

The Karaoke integration communicates with an external website.

Browser storage limits apply.

Clearing website data may delete stored playlists and recordings.

JSON exports provide backups outside browser storage.

## 🛠️ Technology stack

| Technology | Purpose |
|---|---|
| HTML5 | Application structure |
| CSS | Interface |
| JavaScript | Application logic |
| IndexedDB | Media storage |
| Blob API | Binary media |
| FileReader API | File processing |
| LocalStorage | Playback persistence |
| Unicode Regex | Writing system classification |
| Media Session API | System playback controls |
| Screen Wake Lock API | Screen activity |
| postMessage API | Karaoke communication |
| JSON | Playlist exchange |
| Web App Manifest | PWA configuration |

📦 External JavaScript dependencies: **0**

## 📁 Project structure

```text
shenyin/
├── index.html
├── main.js
├── styles.js
├── manifest.json
├── README.md
└── LICENSE
```

| File | Purpose |
|---|---|
| `index.html` | Application interface |
| `main.js` | Application logic and storage |
| `styles.js` | CSS definitions |
| `manifest.json` | PWA metadata |
| `README.md` | Documentation |
| `LICENSE` | MIT License |

## 🚀 Getting started

1. 🌐 Open Shenyin in a compatible browser.
2. 📲 Install the PWA if supported.
3. ➕ Create or import a playlist.
4. 📁 Add audio or video files.
5. ▶️ Start playback.
6. 🔀 Enable random playback or mix languages.
7. 📤 Export playlists for backup or transfer.

No compilation or package installation is required.

HTTPS is required for certain browser APIs.

## ⚠️ Technical limitations

- IndexedDB storage quotas depend on the browser and device.
- JSON parsing requires the document to be loaded into memory.
- Media playback depends on browser codec support.
- Writing system classification does not identify spoken languages.
- Language mixing replaces the previous playlist order.
- No undo mechanism is implemented for language mixing.
- No application-level media deduplication is implemented.
- Cross-tab operation locking is not implemented.
- Language repetition optimisation excludes the transition between the last and first tracks.
- Offline interface availability depends on the deployment configuration.

## 📚 References

- [IndexedDB API](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API)
- [Blob API](https://developer.mozilla.org/en-US/docs/Web/API/Blob)
- [FileReader API](https://developer.mozilla.org/en-US/docs/Web/API/FileReader)
- [Media Session API](https://developer.mozilla.org/en-US/docs/Web/API/Media_Session_API)
- [Screen Wake Lock API](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Wake_Lock_API)
- [Unicode Regular Expressions](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Regular_expressions/Unicode_character_class_escape)
- [Fisher–Yates Shuffle](https://en.wikipedia.org/wiki/Fisher%E2%80%93Yates_shuffle)
- [Progressive Web Apps](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps)
- [Base64 — RFC 4648](https://datatracker.ietf.org/doc/html/rfc4648)

## ⚖️ License

Shenyin is distributed under the **MIT License**.

- ✅ Commercial use.
- ✅ Private use.
- ✅ Modification.
- ✅ Distribution.
- 📄 Copyright and license notice preservation.
- ⚠️ No warranty.
- ⚠️ No liability.

See [LICENSE](./LICENSE) for the complete license text.

[MIT License specification](https://opensource.org/license/mit)
