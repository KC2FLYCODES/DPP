# Credits

## 3D garment models
Downloaded from Sketchfab under **Creative Commons Attribution 4.0** (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/). Commercial use is allowed with credit.
**Changes made:** rescaled, recolored and retextured in DPP Studio. `tee.glb` had its normal data removed to reduce file size. `shorts.glb` was trimmed to the shorts mesh only, with its normal data removed.

| File | Model | Author | Source |
|---|---|---|---|
| `assets/models/tee.glb` | Tshirt | Tabbuso | https://sketchfab.com/3d-models/tshirt-5a21282b2e454d1696547148f617d3d0 |
| `assets/models/hoodie.glb` | Hoodie | Virtual Pandora (virtualpandora) | https://sketchfab.com/3d-models/hoodie-97611a53e3b846f69e0655b210f72b2f |
| `assets/models/crewneck.glb` | Basic sweatshirt | Alexander Kurmanin (kurmanin) | https://sketchfab.com/3d-models/basic-sweatshirt-92800a4c11ce4b8daccb75e60035535f |
| `assets/models/longsleeve.glb` | Male Basic longsleeve | Alexander Kurmanin (kurmanin) | https://sketchfab.com/3d-models/male-basic-longsleeve-5eb65aa464e245d7bc6f29c127fba9e3 |
| `assets/models/pants.glb` | Male pants (Jeans) | Alexander Kurmanin (kurmanin) | https://sketchfab.com/3d-models/male-pants-jeans-6bee760f49614feb95baa459f40cf11b |
| `assets/models/shorts.glb` | Male Tshirt and Shorts - Plain Texture | kane_sk06 (kanesk06) | https://sketchfab.com/3d-models/male-tshirt-and-shorts-plain-texture-06b9009696a64e1f87b5400ddbab1cdd |
| `assets/models/socks.glb` | Socks mockup | Yorus01 | https://sketchfab.com/3d-models/socks-mockup-a994948bc5364da5a8b2dd0c1bb4142b |
| `assets/models/socks-noshow.glb` | Wool Sock | bahayalniz | https://sketchfab.com/3d-models/wool-sock-121d8e17447d4e79b2d289ee9c13bd98 |
| `assets/models/boxers.glb` | Mens Boxers Color 003A | Arabian | https://sketchfab.com/3d-models/mens-boxers-color-003a-aeab3677db304519b52c5e1586fe6ab9 |
| `assets/models/pants-slim.glb` | Male Grey Jeans | zulfiqarhussain555 | https://sketchfab.com/3d-models/male-grey-jeans-c9194aae802448d6906bee7d15893feb |
| `assets/models/scarf.glb` | Scarf | Axiengine | https://sketchfab.com/3d-models/scarf-913f7960927b44119a0b762d8f1786aa |
| `assets/models/balaclava.glb` | Balaclava 2 | vicente betoret ferrero (deathcow) | https://sketchfab.com/3d-models/balaclava-2-bb898f23a75a4902b9b65a6cf3cd2c38 |

| `assets/models/watch-sport.glb` | BOCCIA Titanium Wrist Watch (animatable) | blackcube4 | https://sketchfab.com/3d-models/boccia-titanium-wrist-watch-animatable-8136799785b0440e8507b46574de282b |

`watch-sport.glb` is the case only: the bracelet, dial, hands, glass and all brand marks were removed, the pose was baked, and the mesh was re-centred on the dial. DPP Studio draws its own dial, hands, crystal and straps on it.
Further changes, December 2026, made in Blender:
- `tee.glb`: its neck patch joined to the body, welded watertight and simplified from 202k to 65k vertices (the first pass on 14 December left small holes that showed round the neck).
- `tee-open.glb` and `crewneck-open.glb` (new, derived from `tee.glb` and `crewneck.glb`, same authors and license): the modelled crew rib smoothed into the shoulder line, and on the crewneck the rib's inner fold cut away. Used only under collars DPP Studio builds itself (mock, quarter-zip, polo, rugby), and as the block for the jacket (varsity, bomber).

## Watch arm
| File | Model | Author | Source |
|---|---|---|---|
| `assets/models/watch-arm.glb` | Hand | Artec 3D | https://artec3d.com/3d-models/hand |

"Hand" by Artec 3D (artec3d.com), licensed under Creative Commons Attribution 3.0 Unported (https://creativecommons.org/licenses/by/3.0/), per the license file shipped with the download (the web page lists CC BY 4.0).
**Changes made** (Blender, `dpp-render/hand_build.py`, December 2026): mirrored from a right hand to a left hand, fingers and thumb re-posed to a relaxed watch-wearing pose, the flat wrist cap replaced with a modelled forearm, decimated from 800k to 26k triangles, and a 2048 px normal map baked from the posed high-resolution scan with procedural skin pores on the forearm.
- `shirt.glb` (new, derived from `longsleeve.glb`, same author and license; `dpp-render/shirt_build.py`): one flat subdivision, the lower body reshaped into a shirttail hem (lowest at CF and CB, rising 2" to the side seams), and a back yoke seam cut and pressed in 4 1/2" below the back neck. Used for the button-up.
- `hoodie.glb`: body surface smoothed and simplified from 133k to 74k vertices.
- `crewneck.glb` and `longsleeve.glb`: color and emission textures removed, and normal maps blurred.
- `balaclava.glb`: normal map removed.
- `pants.glb`: trimmed to the pants mesh only, with the rig's pose baked in and its textures except occlusion removed.

`boxers.glb` was simplified (duplicate surfaces removed, vertices clustered from 548k to 163k) and its detail maps reduced to 512 px. `scarf.glb`, `pants-slim.glb` and `balaclava.glb` had their color textures removed and normal maps reduced to 1024 px.

## Libraries and fonts
- [three.js](https://threejs.org) (MIT), loaded from jsDelivr.
- [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) by Garrett Johnson (MIT), loaded from jsDelivr to speed up raycasts.
- [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer) by Garrett Johnson (MIT), version 0.0.23, loaded from jsDelivr only when a photo render is made.
- [model-viewer](https://github.com/google/model-viewer) by Google (Apache-2.0), version 4.0.0, loaded from jsDelivr only when View in AR is opened.

## Fit reference blocks
The fit reference tables (`FIT_REFS` in `script.js`) are published garment measurements read from each brand's own product-page size table in December 2026: Represent (Owners Club T-Shirt, Owners Club Hoodie) and Cole Buxton (CB Initial T-Shirt, Italic Cole Buxton Hoodie). They are used as a proportion reference for DPP's own patterns only. No brand names, logos or designs are used on DPP product, and the brands are not affiliated with DPP.
- Fonts: Archivo Black, Archivo, Inter, Anton, Instrument Serif, UnifrakturMaguntia and JetBrains Mono, via Google Fonts (SIL Open Font License).

## Brand
The DPP logo and brand assets belong to Don't Postpone Passion and are not covered by the licenses above.
