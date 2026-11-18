# Karaoke Coach

A static karaoke player with an encrypted song library.

Open https://karpatic.github.io/karaoke-coach/ and enter the library password supplied by its owner. Just my voice works while the songbook is locked. Microphone access requires browser permission.

Song audio, lyrics, titles, and pitch data are encrypted before publication using AES-256-GCM and a password-derived key. The public salt and KDF parameters are in vault.json. Passwords and decrypted data are not sent to a processing server or written to application storage. Locking clears the current library and stops playback and microphone capture.

This is a client-side encrypted library, not server authentication. Anyone can download the ciphertext and try passwords offline; use a strong unique password when preparing a library. Song preparation and encrypted export happen separately on the owner's computer.

DM Sans and Space Grotesk are bundled locally with the OFL licenses in fonts/.
