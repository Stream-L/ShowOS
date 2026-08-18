# @showos/terminal

The terminal is a read-only web application served over the venue LAN by the
desktop app. It is intended for phones, tablets, and backstage computers.

A user selects an assigned role and sees only the relevant current/next
program, timing, connection health, and instructions. The terminal cannot
change Runtime state in MVP. On reconnect it requests a complete snapshot
before accepting incremental events.

