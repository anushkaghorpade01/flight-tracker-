# handbench (research tool)
Swift CLI used to benchmark the built-in camera and Apple Vision hand pose on a MacBook Air M2 (macOS 15).
Build: `swiftc -O handbench.swift -o handbench`. Modes: `formats`, `capture`, `vision`, `serve` (WebSocket on 127.0.0.1:8765).
Not used by the app. Measured on 2026-12-11: FaceTime HD camera max 30 fps in every format (1080p/720p/480p); Vision hand pose 10-16 ms/frame,
29.8-30 Hz sustained; WebSocket loopback ~1 ms. Vision returns 2D landmarks only (no metric world landmarks).
