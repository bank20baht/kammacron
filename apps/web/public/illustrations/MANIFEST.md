# Rural workshop object illustrations

Current direction: humble, durable, familiar things from a Southern Thai rural working household
or workshop. One main object, plain practical construction, honest material texture and modest
wear. No kanok/flame motifs, lotus emblems, filigree, carved borders or ceremonial/luxury styling.
The buffalo remains the primary brand logo, separate from small card decorations.

All seven assets are **384 × 384 WebP, 1:1**, alpha-transparent with uncropped silhouettes, intended
for 48–96px display (up to 128px for empty clouds). Fine cobalt/white/light-blue printmaking grain
is retained; restrained orange is used for a functional part, rust or worn paint. The banknote
accent uses faded gray-green within artwork only. No new functional UI color tokens are added.

The earlier ornate objects are archived in `docs/design/ornamental-object-archive/`; landscapes
remain in `docs/design/landscape-archive/`. Neither archive is shipped as runtime decoration.
Current URLs use `v=workshop-2` to refresh caches. Both themes use the same transparent objects.
Labels, metrics, statuses and actual dates remain real UI content.

| Identifier | Filename              | Intended component/state         | Object                                              |
| ---------- | --------------------- | -------------------------------- | --------------------------------------------------- |
| cloud      | objects/cloud.webp    | Idle worker; empty states        | Ordinary puffy cloud, no spirals or motifs          |
| gear       | objects/gear.webp     | Running worker; run-count metric | Plain worn steel gear                               |
| mug        | objects/mug.webp      | Paused worker                    | Sturdy enamel work mug, a work-break metaphor       |
| mirror     | objects/mirror.webp   | Review metric                    | Cheap rectangular tabletop mirror with simple stand |
| clock      | objects/clock.webp    | Cron jobs with no project        | Plain round wall clock, straight ticks, no numerals |
| rice       | objects/rice.webp     | Completed metric                 | Rice sheaf tied with plain rough twine              |
| banknote   | objects/banknote.webp | Cost metric                      | One modest folded generic note                      |

## Banknote

The cost card uses one folded note in its existing small decorative corner. It is a generic
illustrated note with abstract faint hatching, no actual denomination, portrait, official seal,
serial number or readable text. No currency data is baked into the art.

## Generation

Built-in imagegen edits each previous object (hourglass → mug, loupe → standing mirror,
coin → folded banknote). The resulting 1254 × 1254 PNGs are resized and encoded as transparent
WebP, quality 85. No background, CSS mask, theme filter, blend or new animation is applied.

Shared edit direction followed by the subject-specific requirements:

> Edit target: the attached current kammacron decorative object. Replace its ornamental treatment with an ORDINARY, WELL-USED, DURABLE everyday item from a working household, rubber smallholding or rural workshop in SOUTHERN THAILAND. The brand means manual laborer: humble, practical, sturdy, tangible, economical, cared for and used for years. Preserve the airy hand-drawn cobalt/white/light-blue Risograph linework and light stippled print grain, with very restrained orange accents, but give objects honest material texture, blunt simple construction, modest scuffs, dents, paint chips and plain joints. Absolutely NO KANOK, Thai flame motifs, lotus emblems, floral engraving, paisley, arabesques, temple decoration, decorative finials, carved borders, polished luxury, ceremonial objects, palace ornament or fantasy. Do not decorate plain surfaces. Tiny orange areas may be rust, paint wear or a practical part, not ornamental jewelry. One isolated main object, square 1:1 canvas, centered with 12% transparent safety margins, complete silhouette, genuinely TRANSPARENT background. Readable at 48–96px. No person, animal, buffalo, scenery, buildings, tabletop scene, floor, landscape, cast shadow, glowing halo, backdrop, white rectangle or frame surrounding the asset. No text, letters, logo, denomination, numeral, watermark, photorealism or glossy 3D. No added money except the specific subtle banknote requested in that subject.

| Identifier | Subject requirements                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cloud      | Replace the ornamental curled cloud with ONE SIMPLE NATURAL PUFFY CLOUD, ordinary uneven rounded billows and soft pale-blue stippling. Plain blue contour, no curls, spiral, tail, flame, orange emblem, rain, sun, paper money or decorative symbol. Much less ornate and visually light.                                                                                                                                                                                                                                                                                                                                                                   |
| gear       | ONE old plain steel workshop gear with a solid practical hub and blunt squared teeth, slight wear and a few orange rust flecks. REMOVE ALL ENGRAVED FLORAL OR FLAME PATTERNS from its faces. No extra gears, chains or money.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| mug        | REPLACE THE HOURGLASS ENTIRELY with ONE stout old enamel workman's mug, white enamel with a plain cobalt rim and a strong simple handle. A few honest small chips reveal steel, modest worn paint, a tiny orange rust spot. Everyday rural Southern Thai tea/coffee mug used during a work break. Not a porcelain teacup, not ornate, no saucer, spoon, hourglass, money or steam composition.                                                                                                                                                                                                                                                               |
| mirror     | REPLACE THE MAGNIFYING GLASS ENTIRELY with ONE humble RECTANGULAR TABLETOP MIRROR on a sturdy simple folding stand. A cheap old cobalt-painted wood/metal frame, plain rectangular pale-blue reflective glass, one small scuff; practical rural household mirror. No curved decorative frame, handheld mirror, handle, magnifying glass, reflected scenery, face, money or ornament.                                                                                                                                                                                                                                                                         |
| clock      | ONE ORDINARY ROUND WALL CLOCK from an old rural kitchen/workshop, plain cobalt plastic or metal circular case, white face, simple dark-blue hands and straight tick marks, slightly scuffed case. No numerals. REMOVE hanging chains, pointed ornaments, decorative surround and all kanok. No money or other props.                                                                                                                                                                                                                                                                                                                                         |
| rice       | ONE modest sheaf of harvested rice tied with ordinary rough twine, a plain functional knot and uneven stalk ends. REMOVE ORNAMENTAL RIBBONS AND FLAME MOTIFS. Airy blue contour and faint orange straw/twine accent, no other props or money.                                                                                                                                                                                                                                                                                                                                                                                                                |
| banknote   | REPLACE THE ORNAMENTED COIN ENTIRELY with ONE OLD FOLDED BANKNOTE, like a modest bit of cash kept in a rural worker's pocket. Small unpretentious slightly creased paper, muted gray-green with fine cobalt hatching and white/light-blue areas, only tiny warm wear. Show a simple rectangular folded paper silhouette and abstract currency-like border. Generic decorative illustration only, no actual currency design, monarch portrait, official seal, security features, denomination, numerals, serial number or readable text. Not luxurious, no stack, coin, wallet, props or kanok. This is a small subordinate cost-card decoration, not a hero. |
