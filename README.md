- **Zips + pulls (Dec 22, second pass).** Hoodie gets a **Front: Pullover / Full zip** switch (#5 separating zip from the hood's neck to the bottom of the waistband, POM FZ1, BOM + construction rows). On the full zip the kangaroo pocket is split at the zip: each half has a finished, edge-stitched inner edge with bar tacks top and bottom. Where a zip crosses a knitted rib waistband (full-zip hoodie, bomber) the facing strips switch to the rib's colour and knit, and the zip follows the rib's real surface to the hem. Stitching on pants and bags: sweatpants get a twin-needle coverstitch on each rib cuff and their waistband channel rows follow the stitch colour; the satchel adds edge stitching down both edges of the webbing strap and a box-X on each ring tab; the **Topstitching** switch (Visible / Hidden) now shows for pants and bags too and hides every stitch row on them. Shirt **Cuff closure**: Button, DPP button (die-cast, DPP mark struck), DPP cufflink, or Custom cufflink (engraved, up to 6 characters), in gold, steel, gunmetal or black; it sits on the outer side of each cuff, centred on the cuff, with the overlap's edge-stitched fold beside it, and the tech pack's cuff row follows the choice. The two cufflink options turn the cuff into a French (double) cuff, folded back along the sleeve's real hem. **Undo / Redo** in the studio (buttons over the 3D view, Ctrl+Z / Ctrl+Shift+Z): every change, presets included, per design, 40 steps, in memory. Pants frame with clear headroom under the view toolbar. Sweatpants' waistband channel rows are raised thread like every other stitch row. Watches shown on a wrist pick the skin tone from a swatch row (Off, nine tones fair to ebony, or a matte display form); the deeper tones were made less orange. Crew necks are a built rib band (rolled over the top, laid down the body for the rib height, twin-needle coverstitched) instead of paint on the mesh, and crewneck sweats get a V-stitch under the front neck (switchable under Collar). Polo collars hug the neck with their points close over a 5" placket that runs up into the stand. Picking Flannel on a solid piece adds a plaid built from its colour (Undo for solid). Varsity snap caps carry the DPP mark struck into the dome, in every snap finish. Raycasts run through three-mesh-bvh (MIT, loaded from jsDelivr; the studio falls back to plain raycasts if it can't load), so stitching, zips and pockets build several times faster. Every zip (quarter-zip, bomber, full-zip hoodie) takes a **Pull**: DPP tab with your engraving (up to 8 characters), the DPP sideways hourglass (die-cast, any zip supplier can cast it from the flat), a folded leather tab (colour pick, debossed and burnished with your engraving, edge-stitched), a braided cord with a metal tip (colour pick), or a plain ring. The pull goes into the zip's BOM spec.
- **Seams + stitching upgrade.** Stitch rows are now raised thread (they catch the light, not just paint), side and shoulder seams show as pressed grooves on every top (a shirt's felled side seams carry two rows), and jeans get topstitching laid on the mesh: twin rows round the waistband, a J-stitch fly with a bar tack, and twin hem rows that follow the hem line round each leg (gold-copper thread on denim unless a stitch colour is picked). The painted crew rib band now follows a smoothed neckline, which removes the lobes that showed at the back neck on contrast-rib crews.# DPP Studio

The internal design room for Don't Postpone Passion. Use it to prototype tees, fleece and the Teranga wood watch in 3D, build print artwork, turn reference photos into blanks, and output manufacturer tech packs.

**Preview:** GitHub Pages URL in the repo sidebar. With the team cloud on, everyone signs in with Google (or email). Without it, each device asks for its own PIN.

## Where your work lives
**Team cloud on** (a `cloud-config.json` file sits next to `index.html`): designs, artwork images, renders, notes and reviews sync live between everyone on the studio list. Each device also keeps a copy, so the studio still opens and saves offline and catches up when it reconnects. The first time a device signs in, it uploads any designs it had stored locally.
**Team cloud off:** designs save in this browser only. To hand work over, use **Tech Pack → Export JSON** and **Settings → Import**.
Either way, run **Settings → Export full backup** now and then.

## Working together
- **Who's here:** a monogram in the header (and on Library cards) shows a teammate who has the same design open.
- **Review:** use **Send for review** in the header. The reviewer gets a count on the Library tab and a **Needs review** filter. **Approve** moves the status one stage on (Concept → Sampling → Approved → Production; Revision → Approved). **Changes** sends it back with a note: Sampling and later stages drop to Revision, and the note goes into the thread. Every action is written to the tech pack revision log.
- **Notes on the model:** in 3D Studio, press **N** (or the **Note** button) and click the piece to pin a note there. Numbered pins stay on the model. Clicking a pin or a note flies the camera back to the view it was written from. Notes support replies and **Resolve**. Use the field under the list for a general note with no pin. Library cards show the open-note count.
- **Two people editing the same design:** if a teammate saves while you have it open, a bar asks whether to **Load theirs** or **Keep mine**. Review decisions and status changes always come through live.

## Logos, text & patches anywhere
In 3D Studio, under **P · Logos, text & patches**, add a logo, any text, an image or a patch, then click the garment where it goes. There's no limit on how many you add.
- **Each item:** set its width in inches, rotation, color and font. Use **Move** to click a new spot, or **Duplicate** to drop a copy.
- **Wrap around curves:** turn this on so the art bends round the side seam, a sleeve or the hood instead of stretching.
- **Made as:** screen print, puff, embroidery, and so on. A patch can be woven, chenille, embroidered, leather or PVC, in a rectangle, rounded, circle, shield or die-cut to the art. Backing and edge colors are both editable.
- **Tech pack:** every placement is listed on the Artwork page with its location, inches from HPS and CF, size and colors.

## Fonts
Text in the Artwork tab and 3D text placements share one font list: 17 built-in fonts, including Bebas Neue, Oswald, Bungee, Pirata One (gothic), Permanent Marker and Rock Salt. Choose **+ Upload a font file…** (TTF, OTF, WOFF or WOFF2) to add your own. It's saved with the design and syncs to the team.

## Fit is true to size
Switching Boxy / Regular / Oversized rewrites the POM: chest, body length, shoulder, sleeve and armhole. The 3D model then reshapes to those numbers at the **View size** you pick. The chest is measured on the mesh and matched in inches; sleeves lengthen and widen; oversized drops the shoulder. The stage label shows the live numbers. Left and right sleeves can be different colors.

## Team cloud setup (one time, about 15 minutes, free plan)
1. Go to [console.firebase.google.com](https://console.firebase.google.com) and click **Add project**. Name it `dpp-studio`; Analytics is optional. The free Spark plan is enough: no Cloud Storage is used, because files are stored in Firestore.
2. **Build → Firestore Database → Create database**, production mode, region `us-east1`.
3. **Firestore → Rules:** paste in the contents of `firestore.rules`, then **Publish**.
4. **Build → Authentication → Get started.** Enable **Google**. Enable **Email/Password** too if anyone needs a non-Google login; create that person's account under **Users**.
5. **Authentication → Settings → Authorized domains:** add `kc2flycodes.github.io`.
6. **Firestore → Data → Start collection** named `members`. Add one document per person. The **document ID** is their sign-in email, lowercase. Give each document a string field `name` (e.g. `Karim`, `Kendrick`). Only those emails get in.
7. **Project settings → Your apps → Web (</>)**: register the app and copy the `firebaseConfig` object. Save it as `cloud-config.json` in the repo root, as JSON with quoted keys:
   `{"apiKey":"…","authDomain":"…","projectId":"…","storageBucket":"…","messagingSenderId":"…","appId":"…"}`
   This config is public by design. Access is enforced by the rules and the `members` list, not by hiding the key. Also restrict the key to `kc2flycodes.github.io` under Google Cloud → APIs & Services → Credentials.
8. Upload `cloud-config.json` to the repo. Reload the studio and sign in.

Free-tier headroom: saves are batched (one write per design every few seconds of activity), so two people working all day stay far below the 20K writes/day limit.
## Tabs
| | |
|---|---|
| 01 Library | All designs, status pipeline, search and filters. Duplicate and delete work from the card hover menu. |
| 02 3D Studio | Silhouette, fit, fabric and colors for garments. For the watch: case, bezel, dial, edition N°, strap woods, movement. Print placement is in inches from HPS. Exports PNG and GLB. Use "Save renders" to send views to the tech pack. **Turntable video · MP4** (under **E · Output**) records a 6-second, 1080 × 1080 H.264 loop on the backdrop you picked: one full turn for garments and bags, a swing round the dial for a worn watch. It plays on any phone and loops on Instagram. It needs a current Chrome, Edge or Safari, and the first export loads a small video writer from the web. Colors render true to the swatch: the studio uses neutral tone mapping, so a lit front panel reads at the hex you picked. |
| 03 Artwork | Layered front/back print art on a 14 × 14 in zone. Supports image, text, DPP mark and shapes. Undo with Ctrl+Z; paste images with Ctrl+V. |
| 04 Capture | Drop or paste a photo. It cuts the background and pulls the palette. From there: build a 3D blank, crop and lift a graphic onto the artwork, or let Claude draft the spec (needs an API key in Settings). |
| 06 Suppliers | Supplier database, vetting and the design finder. See *Suppliers* above. |
| 07 Drops | Plan a drop: launch date, which designs, units and size split per piece. Shows the buy, sell-out revenue, gross profit, break-even, PO dates and launch readiness, and prints the line sheet. See *Drops* below. |
| 05 Tech Pack | 6–7 editable pages (the last is Sourcing & suppliers): overview, BOM, graded POM, artwork placement, construction, costing and revision log. Print to PDF or export CSV. The Overview carries a **Style description** written from the 3D spec (silhouette, fabric, construction, double waist, contrast, finish, branding, size run); it rewrites itself as the design changes. The shell-fabric BOM row follows the fabric picked in 3D Studio. Table cells wrap, so long specs print in full. |

## Bugs
Open a GitHub issue. Include the tab, what you clicked, and a screenshot. If the browser console (F12) shows red errors, include those too.

## Collars, sleeves & trend presets (tops)
In 3D Studio, tops get **K · Trend presets**, **N · Collar & ribs**, **R · Rugby hoops** and an expanded **S · Sleeves**:
- **Trend presets (FW26):** Ringer tee, Rugby, Polo, Quarter-zip, Raglan baseball, Hockey jersey and Football jersey. A preset sets the collar, sleeves, stripes and trim colours and, where the look needs it, the fabric, fit or silhouette. Body colour and prints stay.
- **Collar styles:** crew rib, mock neck, polo (knit collar + 3-button placket), rugby (woven twill collar + 2 rubber buttons), henley, quarter-zip (stand collar with a real zip: tapes, teeth, slider, pull) and V-insert. Polo and rugby leaves are draped onto the body (they lie on the shoulders and back and run down the chest at the points); mock and quarter-zip stands sit on a cleaned neckline (the body's own crew rib is smoothed away) with the zip running in one line from the stand down the chest. Each has its own colour and fabric (1×1 rib, 2×2 rib, flat-knit, woven twill, self). Placket and button colours are editable, and so is the zip finish.
- **Sleeves:** set-in or raglan, left and right colours, their own fabric (e.g. mesh or nylon sleeves on a cotton body), cuff (or tee hem band) colour and fabric, and 1–3 hockey / varsity stripes at the elbow or the cuff.
- **Body:** rugby hoops on the body or body + sleeves, any width. Fleece gets its own waistband rib colour.
- Collar, cuffs and waistband follow **Rib / trim** until set; **= Rib / = Body / = Sleeve** buttons hand a colour back to its default.
- **How a polo / rugby collar is seated (Dec 2026):** the body's own crew neck is reshaped under the collar, the way a factory sews one on. The rib is lowered under the seam, the back neckline is eased up to meet it, the rib's inner layers are cut away, and a twill neck tape runs across the inside of the back. No shards or flaps show through the front opening, at any angle.
- **Cuffs and hoops:** a cuff or tee hem band follows the sleeve's real hem edge, not a straight cut, and is knit in 1×1 rib by default. Hoops are counted up from the cuff, so a full band always meets it. Where a contrast sleeve or hoops change at a set-in armhole, a sewn seam with a topstitch row runs along it.
- **Tech pack:** the style description, the Materials spec, the flats, and the POM (CL1–3, PL1–2, QZ1, VI1, VN1, RG1, ST1, HP1), BOM and construction rows are all written from these choices. Supplier and unit cost typed into those rows are kept.
- **Dec 18 2026 additions:** a true **V-neck** (rib band mitred at the point, opening in shadow), **T · Tipping** (one or two stripes knitted into the collar, cuff and hem rib, drawn per pixel so they stay sharp on the coarse mesh), a **Speckle fade · knit dégradé** body pattern (every stitch one colour or the other, single stitches thickening to solid; set the fade colour, where it starts and the stitch size), and four presets from Kendrick's references: Varsity V-neck, Heritage polo sweat, Chunky knit crew, Speckle fade knit.

## Jackets (Dec 18 2026)
A **Jacket** silhouette in two styles (**N · Collar & ribs → Jacket**), both on the crewneck block with its crew rib smoothed away, with knitted 2×2 rib collar, cuffs and waistband, and their own fabrics (**Wool melton · 24 oz**, **Flight nylon · MA-1 twill**, and **Varsity sleeve leather** for the sleeves).
- **Varsity:** a 2 1/4" rib stand collar (tipping is knitted into the collar as one or two bands, and into the cuffs and waistband), and a self-fabric snap placket from the collar to the bottom of the waistband: left front over right, a turned edge with a topstitch, and six 15 mm domed ring-prong snaps in the **Snaps** finish (nickel, gunmetal, brass, matte black).
- **Bomber:** a 2 1/2" rib stand collar and a full-length #5 separating zip from the top of the collar to the bottom of the waistband, following the chest and the draw of the rib.
- **Presets:** **Varsity jacket** (navy melton, cream leather sleeves, gold double tipping, brass snaps) and **Bomber jacket** (olive flight nylon, gunmetal zip).
- **Tech pack:** a jacket POM (front length FR1, snap spacing SN1, collar CL1), a jacket BOM (shell, quilted lining, knitted rib set, welt pockets, zip or snaps with a YKK 5MR reference), jacket construction rows, and the flat shows the stand, tipping and the zip or snap line.

## Pants (Dec 18 2026)
- **Style:** Jeans (straight leg, not fitted: thigh 12", knee 9", opening 8") or Sweatpants (elastic waist with drawcord through two eyelets, channel stitching, tapered leg into 3" 2x2 rib cuffs). Switching rewrites the fabric, POM and the trims in the BOM (rows with a supplier or cost typed in are left alone).
- **Belt loops (jeans):** Classic 5-loop, Workwear 7-loop, and three DPP loops any jeans factory can run with standard operations: **DPP Gold bartack** (triple bartacks in #B98A4A), **Passion CB loop** (5/8" jacquard tape reading DON'T POSTPONE PASSION) and **Hourglass CB loop** (cut from the DPP hourglass template, gold edge-stitch). The model's crossed-strap centre back is replaced by a real loop on every option. The BOM adds the jacquard tape or the gold bartack thread as needed.
- **Corduroy:** 8-wale and wide-wale, with the pile and channels shaded so the wale reads at any distance.

## Photo renders, AR and sample sign-off (Dec 22 2026)
- **Photo renders:** 3D Studio → Output → **Photo renders to tech pack** path-traces front, back, 3/4 and a detail close-up with soft studio light, bounce and contact shadow, keeping every zone, stitch, wash and print. The first render in a session warms up for up to a minute or two; after that a full set takes about 30 s. The tech pack and Send to supplier use these renders, and they're only redone when the design has changed. **Photo render · JPG** saves the current view at 2048 px.
- **View in AR:** opens the piece at true size. On a phone or tablet, **Place in your space** uses AR in Chrome (Android) or Quick Look (iPhone/iPad). On a computer, spin it or download the GLB.
- **Fit reference block** (tees, crewnecks, hoodies, under Fit): compare the DPP block against the published garment measurements of trend-setting boxy and oversized pieces (Represent Owners Club tee and hoodie, Cole Buxton CB Initial tee and Italic hoodie). Gold marks a point outside tolerance; **Match this block** sets chest, length, shoulder and sleeve with the grade, and Undo reverts. The tech pack prints the reference next to the DPP spec at every size as the fit intent.
- **Sample match sheet** (tech pack page): every designed element (fabric, fit, colours, collar, cuffs, trims, zips, prints, placements, labels, key measurements, construction) with its spec, how the factory checks it on the sample, and a DPP approval. An approval records who and when, and turns into "changed since approval" if that element is edited later, so the factory never builds from an old sign-off.

## Button-up block (Dec 22 2026)
- The button-up now has its own 3D block, `shirt.glb`, built in Blender from the long-sleeve: a real **shirttail hem** (lowest at centre front and back, sweeping up 2" into the side seams, as POM R1 / R2 specify) and a **back yoke** seam 4 1/2" below the back neck, pressed in as a lapped seam with two rows of topstitch on the yoke side. Rebuild with `dpp-render/shirt_build.py`.

## Suppliers (06)
An internal supplier database with vetting, lookup and a finder.
- **Record:** status (Lead → Contacted → Vetting → Sampling → Approved → Preferred, or Paused / Rejected), contact, website + directory listing, location with straight-line miles to Danville, Greensboro and Raleigh, capabilities (types, what they make, techniques, fabrics), MOQ, sample and bulk days, deposit, pricing notes, certificates (with expiry and a *verified at source* tick), an 8-step vetting checklist, red flags, a weighted scorecard, a sample log, and **Used in** (designs linked to it).
- **Finder:** pick a design and a run size. Suppliers are ranked by fit to that design's tech pack: can they make the piece and do its print / embroidery techniques, fabric, MOQ against the run, distance, status, red flags and verified certificates. Each row says why.
- **Tethered to the tech pack:** the Overview **Factory** field and the BOM **Supplier** column autocomplete from the database and link to the record (coloured dot = status). The **Sourcing & suppliers** page lists every linked supplier and the warnings to clear before a factory hand-off (not approved, expired certificates, MOQ above the run, red flags, unlinked BOM rows).
- **Seeded leads**, all at **Lead** and unverified until someone calls:
  - **Nov 23 2026 pass (20 leads):** regional decorators and a few cut & sew shops.
  - **Dec 14 2026 pass (14 leads):** cut & sew for the Danville and Raleigh hubs, plus Raleigh-area decorators.
  - **What the Dec 14 pass found:** nobody in Danville or Raleigh sews apparel for other brands any more (VF, Tultex and Integrated Textile Solutions' South Boston plant have all closed). The nearest real cut & sew is TS Designs in Burlington, then High Point, Winston-Salem and western NC.
  - **Exceptions:** Stitches & Design II (Danville) and Raleigh Workshop (Raleigh) are long shots worth one call each.
  - **Export CSV** is in the left panel.
  - **Deleting a seeded lead** leaves a marker so it doesn't come back on the next load or on another device.
- **P · Pitch & negotiate** (on each supplier, under Commercials) builds a call script from three things: the supplier's type (maker, decorator, fabric lab), a design's tech pack, and its drop plan.
  - **The panel:** pick the design, set your margin floor (default 65%) and where you're calling from (default Danville, VA). The panel shows the units (from the drop, else the run size), your **walk-away price** and the date finished goods are due.
  - **How the walk-away is worked out:** the most landed cost can be at that floor is retail × (1 − floor). Today's landed cost is subtracted from that, and the difference is the room you have. For a maker, that room is added to the tech pack's CMT. For a decorator, the room itself is the most the decoration can cost per piece.
  - **Call script** opens full screen, with six steps: open, questions, the ask, ranked negotiation levers, answers to the common push-backs, and the close. Beside them sit your numbers, ballpark domestic prices, the red flags and a follow-up email.
  - **Buttons:** Call (tap-to-dial on a phone), Copy script, Copy email, Email it, and **Log the call**. Log the call stamps a dated line in the notes, ticks *Intro call* and moves a Lead to Contacted.
- **Team cloud:** suppliers sync through Firestore like designs (rules published).

## Send to supplier
**3D Studio → Output → Send to supplier**, or a supplier record → **O · Sent → Send a design**.
- **What goes out:** renders at 2000 px on the studio background (3/4, front, back, side and a close-up of the neckline / dial / waistband), the tech pack, the artwork files (4096 px PNG) and optionally the 3D model (.glb).
- **Supplier-safe tech pack:** a read-only copy of Overview, Materials & BOM, Measurements, Artwork, Construction and the Sample match sheet (with each element's approval stamp). Stripped before it leaves: retail price, the Costing page, BOM unit / extended costs and supplier names, and the Sourcing page. The Factory field shows the recipient.
- **Private link (team cloud):** `share.html#<token>` shows the renders, the full tech pack (print / save PDF) and per-file downloads. No login. It expires after 30 days, counts views and can be revoked from the supplier record. The token is the only key: nobody can list packets.
- **Channels:** Gmail (compose opens pre-filled), mail app, WhatsApp, the device share sheet (sends the render files themselves), copy message, or download every file (one file each, never a zip). The message is written from the spec: piece, fabric, colour, construction, decoration, sizes, run size and the four quote questions.
- **On the record:** each send is logged on the supplier (date, design, channel, link) and in the design's revision log. A supplier at **Lead** moves to **Contacted**.
- **Preview what the supplier sees** opens the supplier page with the packet before anything is sent (works without the cloud).
- **One-time step:** publish the updated `firestore.rules` (it adds `match /shares/{t}`). Until then the private link step fails with a permissions error. Files, share sheet and downloads work either way.

## Drops (07)
A drop is the plan for one launch: its name and title (e.g. *Drop 001 · Teranga*), launch date and time, status (Planning → Locked → Live → Sold out → Archived), a short story for the line sheet cover, and the designs in it.
- **Add pieces** from the left. Each piece gets 150 units to start; a watch uses its edition cap (changing it here changes the tech pack's edition cap, and the reverse).
- **Size split:** units spread across the design's graded sizes by a default curve that leans L / XL (DPP cuts boxy and oversized): tops XS 4 · S 12 · M 26 · L 30 · XL 19 · 2XL 9 %. Type into any size to set your own split; the units follow, and a new total rescales your split. **Reset to the curve** undoes it. Replace the curve with DPP's own sell-through once the first drop has sold (`SIZE_CURVES` in script.js).
- **Numbers come from the tech packs:** landed cost is the Costing page (BOM + CMT, duty, freight, overhead) and retail is the design's retail price (editable here too). The board shows **the buy** (units × landed), **sell-out revenue** (units × retail), **gross profit**, margin and **break-even** (the share of units that must sell at full retail to cover the buy). Pieces without a cost or a price are flagged; profit, margin and break-even then count only the pieces that have both.
- **PO by:** launch date minus the factory's bulk days (from its record in 06 Suppliers, linked through the tech pack's Factory field) minus 14 days for freight, QC and product photos. Late POs turn red.
- **Ready:** six checks per piece: approved, factory set, costed, priced, tech pack renders saved, no open notes.
- **Output:** **Line sheet** (cover, then three pieces a page: render, style no, spec, composition, colourways, sizes, units, retail) and **Internal sheet** (adds landed cost, margin, the buy, the size split, factory and PO date per piece, and a last page with PO quantities and what's blocking launch). Preview on screen, then **Print / Save PDF** (letter landscape; the page size is set for you). **PO quantities · CSV** has one row per size per piece for the factory order.
- **Team cloud:** drops sync through Firestore like suppliers (`match /drops/{id}`, published Dec 14 2026).

## What you can design
- **Tops:** tee, long sleeve, crewneck, hoodie, jacket (varsity, bomber)
  - **Sections** (under **B · Color**): every paintable part of the top sits in one strip: body, left sleeve, right sleeve, collar (or hood), cuffs, placket, waistband, stripes and hoops, whichever the garment has. **Pick a section on the model** then click the sleeve, hood, collar or cuff on the 3D piece to open that part's colour. These are the same settings as the detailed controls further down. A hoodie's **Hood** colour covers the hood panels and lining (in the body fabric); the flat sketch, tech pack and image prompt show it.
  - **Sleeves:** separate sleeve color. Sleeve logo is either the DPP mark (set its width and distance below the shoulder seam) or the DON'T POSTPONE PASSION wordmark running shoulder to cuff. It can go on the left, right or both sleeves, screen printed or embroidered.
- **Labels and tags** (every category, under **T · Labels & tags**): tops and bottoms carry the woven DPP label inside the back neck or waistband (or a printed tagless label, or none). Scarves and balaclavas carry a woven tab at the hem. Every piece, including socks, bags and the watch, can carry the DPP hang tag; it is on by default for accessories, bags, socks and the watch. **Tag text** is editable (leave it empty for the logo alone), **DPP logo** switches between logo + text and text only, and ground and ink colors are editable. The hang tag shows style number, size (or the edition number on a watch), price and a barcode. The panel previews both, and the tech pack lists them on the Materials page.
- **Bottoms:** pants in straight or slim cut, shorts, boxer briefs.
  - **Double waist** (pants and shorts, under **B · Color**): two builds.
    - **Built-in boxer** (default): a woven yoke caught in the main waistband, gathered into a jacquard elastic that carries the wordmark and the DPP mark, with a one-button fly. Set how much shows above the waist, the elastic height, the yoke fabric (plaid, gingham, pinstripe or solid), the elastic color, the knit-in text and its color.
    - **Second band:** a flat second waistband in the contrast fabric, edge-stitched top and bottom, with its own button.
  - The tech pack follows it: POM rows WB2–WB6, BOM rows for the yoke fabric, elastic, button and fusible, and construction rows are added and updated as you change the 3D. Supplier and unit cost typed into those rows are kept; the rest of those rows is rewritten from the spec. Turn the double waist off and the rows go.
- **Accessories:** hooded wrap scarf, balaclava (merino rib by default; polar fleece and chunky knit also available). The balaclava is built in code on a head form: bound eye opening, neck gathers, a flatlock seam over the crown and down the back, and a twin-needle hem. Its height follows POM A. An uploaded GLB still works.
- **Bags:** barrel duffle in Mini 16", Weekender 22" or Large 26". Pebble, smooth or suede leather, waxed canvas or ballistic nylon. Gunmetal, steel, brass or matte-black hardware, and a separate trim color for the handles, straps and piping. The duffle body is grained leather with smooth straps, thread rows along the straps, zip and end panels (thread color = **Stitch**; left at the default it runs tonal), and a toothed metal zip. Leather-goods detail: slanted saddle stitches at about 6 per inch, painted strap edges, rolled handles that flatten into tabs through the rings, a leather grip sleeve with snaps, a stitched leather zip pull, D-rings on stitched tabs high on the end panels, and a shoulder strap that twists through its snap hooks and folds back with a box stitch. The swing tag hangs from a handle ring (on the satchel, from the strap ring) instead of being pinned through the leather.
- **Mini satchel:** 11¾ × 8 × 4⅛ in crossbody, built in code (an uploaded GLB still works; `assets/models/satchel.glb` is no longer used by default). Boxed body with piped seams, a bound flap that wraps over the top, a zip pocket, webbing tabs with D-rings and a strap with a slider. Every part keeps its own role:
  - shell color and fabric
  - webbing trim for the strap, gussets and pocket
  - hardware finish (brass by default)
  - flap stitch color

  The strap is rebuilt as one smooth webbing band. The shell and webbing show their weave, the flap and pocket are edged with real stitch rows in the stitch color, and the front pocket has a toothed zip. The DPP mark sits in gold on the flap, and logos, text and patches can go anywhere on it.
- **Stamped logos:** Deboss (pressed), Emboss (raised) and Foil stamp are print techniques. They use the artwork's shape only and press it into the material. New duffles start with the DPP mark debossed on the front.
- **Socks:** crew and no-show 3D models, with contrast heel and toe, a contrast cuff and 1–4 athletic cuff stripes. Logos sit on the outer side of the leg.
- **Shorts drawcord:** the cords are their own piece with metal tips and eyelets. Under **B · Color**, **Drawcord branding** weaves the DPP logo, a line of text, or both down each cord, in any color. The cord takes the Waistband / trim color; left at the default it runs a shade off the body.
- **Watches on a wrist:** under **B · Case**, **Shown on a wrist** puts the watch on a full left hand and forearm in one of five skin tones or a matte display form. The arm is a real 3D scan (Artec 3D, CC BY; see CREDITS.md), re-posed in Blender to a relaxed watch-wearing hand with a modelled forearm, 26k triangles with a 2048 px baked normal map for knuckles, tendons and pores, 0.9 MB (ssets/models/watch-arm.glb). It is scaled to the strap loop (width and depth separately), so every strap wraps the wrist with no gap; the watch casts its shadow on the skin and the arm fades out toward the elbow. While the scan loads, the older lathe-turned forearm stands in. Rebuild with dpp-render/hand_build.py (stages view / fingers / pose / arm / full), then bump MODEL_V. Worn watches carry no swing tag; choose **Off** for the watch alone with its tag.
- **Watches:** 5 case shapes, 11 materials, 12 dial styles and 8 strap types, plus 16 one-click style presets. Drawn at true scale (1 unit = 20 mm): 6.5 mm crown, wrist loop about 64 × 50 mm, 3 mm straps and bracelets. Brushed metals carry brush lines, wood shows open grain with every link cut from a different part of the board, and the hang tag is a small swing tag off the strap.
  - **Hour markers:** applied by default. Batons and dots are raised, polished metal, with lume on dark dials. Numerals and the DPP mark at 12 are raised too. Switch to Printed for a flat dial.
  - **Skeleton and open-heart** dials show a full 3D movement: a gear train that turns, a beating balance wheel, Geneva-striped bridges, jewels and blued screws. Dark cases get a black movement.
  - **Case build** has three options:
    - Parametric: any shape.
    - "Sport · modelled": a real modeled round sport case.
    - "Shock · resin": a chunky shock-resistant resin watch with a live LCD that shows the real time, in digital or ana-digi and positive or negative display. You can set the resin color and accent print.

Fabrics per category. Tops: jersey, heavyweight jersey, fleece, waffle, piqué, rugby jersey, athletic mesh. Bottoms: rigid denim, khaki chino twill, corduroy, duck canvas, ripstop, nylon shell, linen, fleece. Each woven fabric has its own surface texture. Fabric patterns (plaid, gingham, pinstripe, woodland camo) work on any garment.

**Washes and distressing** are drawn at real scale across the whole garment, with no seams:
- **Washes:** acid, mineral, stone, vintage fade and bleach splatter. Denim fades on the thighs and knees and gets whiskers either side of the fly.
- **Light distressing:** abrasion where wear really happens, plus frayed raw edges at hems, cuffs and openings.
- **Heavy distressing:** adds rips. On woven fabrics the white weft threads stay across the hole. On pants the rips sit at the knees and thighs.

## 3D models
**Watch realism (Dec 2026).**
- **Contact shade:** every piece, watches included, renders through the ambient-occlusion pass. It seats the case on the wrist, darkens the gaps between links and under the lugs, and grounds the hands and markers on the dial. The sapphire is left out of the AO pass and has a faint anti-reflective coating bloom.
- **Skin:**
  - light scatters under the surface: red bleeds past the shadow edge, so the arm doesn't look like painted plastic;
  - a real skin micro-relief texture, with skin lines and pores;
  - the inner forearm is paler, and the back of the wrist and hand is slightly darker and warmer;
  - the rim light is neutral (watches only).
- **Wood bracelet:** built H-link. The maple side pieces sit half a link off the walnut centres, pinned through both, with flush steel pin ends. The pillowed link shape and the maple / walnut pairing are unchanged.
- **Steel bracelets:** brushed tops with stretched highlights and mirror-polished edge chamfers. The Oyster-style row is a narrow centre link between two wide outer links.

**Knit, quarter-zip and sock realism (Dec 2026).**
- **Knit surface:** jersey, heavyweight, fleece and sock knit are drawn as real stitches: columns of V-shaped loops with a faint yarn twist, every stitch slightly different. The relief fades out once a stitch is smaller than about 2 px, so a whole-garment view reads as smooth cloth instead of aliasing into blotches, and the stitches come back up close. Knits also carry a faint yarn cloudiness. Polar fleece is a soft pile, and rib trims are knitted wales with their loops.
- **Model normal maps:** the sweatshirt's and long sleeve's own normal maps are low-passed when they load. Their folds, gathers and seams stay; the sweatshirt's baked fabric grain (it rendered as stucco) and the long sleeve's baked 1 cm rib go. The list is `MODEL_SOFT_NORMAL`.
- **Quarter-zip:** a #5 metal zip at true size. Domed teeth interlock half a pitch apart on a woven tape, and a tapered slider with a bridge sits at the top. The pull is a 9 × 31 mm tab with a slot and a debossed DPP, hanging down the collar. Below the neck seam the garment's turned edges lie either side of the chain with an edge-stitch row, and the opening closes on a bottom stop and a bar tack. The hardware reflects the studio softbox, like the watches. The stand collar is tiled in the body's own knit with an edge-stitch round it 6 mm under the top.
- **Socks:** the knit follows the mockup's UVs (wales down the leg and along the foot) at 2.1 mm wales. The cuff is a 1×1 rib counted round each leg, and a linked seam runs across the top of the toe.

The garment models live in `assets/models/` and are free Sketchfab models under CC BY 4.0. See [CREDITS.md](CREDITS.md); keep that file with the models.
`tee-open.glb` and `crewneck-open.glb` are open-neck versions of the tee and crewneck, loaded only under a collar the studio builds (mock, quarter-zip, polo, rugby): the model's own crew rib is smoothed away there so the stand sits on a clean neckline. They are made in Blender by `dpp-render/open_neck.py` (tee: `--radial --lean`); rebuild them whenever the base model changes, then bump `MODEL_V` in script.js and the HPS values in `MODEL_OPEN`.
To use your own (CLO, Marvelous, marketplace), go to 3D Studio → Piece → **Upload GLB**, or replace the file in `assets/models/` with one of the same name.

## Files
`index.html` · `style.css` · `script.js` · `assets/` (logo, favicon, models). No build step. Three.js loads from jsDelivr.
`firestore.rules` holds the team cloud security rules. `experimental/team-harness.html` is the two-user sync test (needs the local servers on :8787 and :8788).
`dpp-studio-demo.html` is a single-file version of the app (device-only mode). 3D garments only load when it sits next to the `assets/` folder.

## Kendrick's Dec 22 2026 list

- **Sleeve artwork.** Sleeves (section under Sleeves → Sleeve logo) now take **Your artwork (upload)** or **Custom text** as well as the DPP mark and wordmark: upright or running down the sleeve, width up to 14", distance below the shoulder seam, left / right / both, screen print or embroidery. The image is kept with the design and syncs to the team cloud like any other asset. For art anywhere else (elbow, cuff, back yoke), the Logos, text & patches section still places it wherever you click.
- **Button-up shirt** (new silhouette, code BU): long-sleeve block with a point collar on a stand, a full-length button placket (7 buttons) and barrel cuffs with a button, a patch chest pocket (plaid matched). New **Brushed flannel · 6.5 oz** fabric and a **Flannel shirt** preset in plaid. The plaid runs on across the placket and sleeves at the body's own scale. Tech pack: shirt POM (placket length, cuff height, shirttail), BOM (interlining, front + cuff buttons) and shirt construction (felled seams, yoke, barrel cuffs, shirttail hem).
- **Visible stitching** on every top: hem and sleeve-hem coverstitch (twin needle), cuff and waistband seams, neck coverstitch and armhole topstitch, drawn in the Stitch colour (= Body gives a tonal thread). Toggle under Colour → Topstitching.