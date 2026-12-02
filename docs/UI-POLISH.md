# Linux desktop UI polish

Reproduce with the European fixture in [Try the map with synthetic data](../README.md#try-the-map-with-synthetic-data). Select **atlas-demo**, keep the UTC interval **2026-12-01 12:00:00 to 12:00:12**, set the device to **46.9, 2.4**, and use **Fit Destinations** in Map. Compare 1360 × 900 and 700 × 600.

| Screen or interaction | Observed behavior | Desired behavior | Priority |
| --- | --- | --- | --- |
| Traffic tree and range toolbar at 700 × 600 | The range trigger reads “Selec…” and endpoint addresses usually truncate before the port or protocol. | Let the trigger display the full range label. Give the endpoint address more room while retaining the full details on keyboard focus. | Medium |
| Graph bucket readout at 700 × 600 | The received rate can split across lines between MiB and /s. The timestamp often wraps across three lines. | Keep each rate and unit together. Give the timestamp a predictable wrap while keeping previous and next bucket controls visible. | Medium |
| Map toolbar at 700 × 600 | Device Location and Destinations stack as plain text controls above Search. Their hover and focus states carry most of the visual indication that they open menus. | Make both controls visibly actionable in the existing toolbar and maintain their full labels and keyboard focus rings. | Medium |
| Map labels and paths in the European fixture | At compact size, region labels, marker labels, and connection lines compete near the device and dense destinations. | Keep the device, selected destination, and its path easy to find. Reduce the visual weight of secondary basemap labels and paths. | Low |
| Summary at 1360 × 900 | The selected application appears in the Summary header and first ranking row, with a wide empty area below two ranked items. | Refine type hierarchy and spacing so the exact totals and active interval lead, with clear selection context in both views. | Low |

The comparison pairs were captured from the installed preview.10 package in Ubuntu with the synthetic fixture. Expand the atlas-demo row to reproduce the endpoint truncation. [Normal 1360 × 900](../target/linux-preview/rc-preview.10/ubuntu-installed/compare-normal.png) · [Compact 700 × 600](../target/linux-preview/rc-preview.10/ubuntu-installed/compare-compact.png)
