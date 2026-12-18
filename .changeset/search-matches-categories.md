---
"@the-rfp-hub/api": patch
"@the-rfp-hub/mcp": patch
---

The `q` search on `/v1/opportunities` now also matches each of an opportunity's categories, so a listing tagged "Post-Quantum" is found by a search for "quantum" even when its title, summary and description never say it.
