# Karaoke Coach

A static karaoke player with an encrypted song library.

Open https://karpatic.github.io/karaoke-coach/ and enter the library password supplied by its owner. Just my voice works while the songbook is locked. Microphone access requires browser permission.

Song audio, lyrics, titles, and pitch data are encrypted before publication using AES-256-GCM and a password-derived key. The public salt and KDF parameters are in vault.json. Passwords and decrypted data are not sent to a processing server or written to application storage. Locking clears the current library and stops playback and microphone capture.

This is a client-side encrypted library, not server authentication. Anyone can download the ciphertext and try passwords offline; use a strong unique password when preparing a library. Song preparation and encrypted export happen separately on the owner's computer.

DM Sans and Space Grotesk are bundled locally with the OFL licenses in fonts/.

## Stage lights

Open **Stage lights** below the player. Press **Listen** to preview the song mix or **Play** to sing. For a quick demo, choose **Try a mix → Three bands**. Bass, mids and highs light up separate thirds of the strip.

- **Song mix** follows playback at the current backing and guide levels. **Song + mic** adds the live microphone to the analysis. For **Just my voice**, choose **Mic only** and press **Turn mic on** in the player. The Lights panel never requests microphone access. Only lighting commands go to the strip.
- **Keep current effect** starts with brightness control. Select one of 31 effects, choose a frequency band for a single control, or use **Effect mix** to edit individual routes. **Open mix** and **Save file** exchange `.lights.json` patterns and A/B blends with [Lights](https://karpatic.github.io/lights/bt.html) and [WebDeckDJ](https://karpatic.github.io/webdeckdj/). Mix files leave out music, microphone samples and hardware settings.
- To use a physical strip, disconnect its other controller first. In a Web Bluetooth browser on HTTPS or localhost, press **Connect Bluetooth** and choose **Music Strip**. **Live** means changes go to the board. Leave **LED count** on Auto to use the strip’s length. An existing layered scene requires confirmation before replacement because the strip reports only a summary. Set the wiring, color order, brightness ceiling and current limits in Lights.
- Collapse the panel to keep a connected strip running. Pausing restores the selected effect’s unmodulated settings. **Disconnect** and **Lock songbook** restore those settings and release Bluetooth. Disconnect before closing the page, since abrupt connection loss can leave the last frame on the strip.

The encrypted player keeps changes in the current session and never saves a strip ID. The bundled Lights renderer and WebDeckDJ modules include their licenses under `vendor/lights/`.
