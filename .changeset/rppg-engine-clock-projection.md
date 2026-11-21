---
"@elata-biosciences/rppg-web": patch
---

The engine keeps its clock in 64-bit milliseconds, so rates stay right after days of uptime; its sine and cosine tables are built once and kept; and the colour projection subtracts the scaled second axis as the CHROM method defines it, so a lamp's flicker no longer cancels the pulse colour. The projection change alters engine fields for callers that read them directly.
