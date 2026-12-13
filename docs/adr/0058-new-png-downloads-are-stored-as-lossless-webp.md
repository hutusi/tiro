# ADR 0058: New PNG downloads are stored as lossless WebP

Status: accepted (2026-12). Amends ADR 0049, which rejected re-encoding
images in the processor. That rejection still holds for lossy copies and for
rewriting the images the vault already holds, and this does neither.
Changes nothing in the document format. `.webp` was already an asset the
processor writes and the site serves, so `tiro.schema` is unchanged.

## Context

The owner asked whether clipped images should be converted to WebP, or
another format, to save space.

On 2026-12-12 the vault (at b03cb3c) held 2,589 images, 601 MB in all. PNG
was 910 files and 342 MB of that, JPEG 1,336 files and 166 MB, GIF 64 MB,
WebP 23 MB, and SVG and AVIF under 7 MB together. New images were arriving
at 150–200 MB a month from September to November. The vault's git pack was
599 MB, about the size of the tree. Images do not compress any further, and
history holds few deleted ones.

Readers were already taken care of: ADR 0049 serves a lossy WebP copy, at
most 1600 px wide, in place of every large image. What was left was the vault
itself. Every clone carries it, the job's host among them (ADR 0046), and
GitHub recommends keeping a repository under 1 GB, and strongly under 5 GB.

## Decision

The processor's image stage stores a newly downloaded PNG as lossless WebP,
under the same name with a `.webp` extension, when it can do so exactly and
it pays (`packages/processor/src/png-webp.ts`).

- **Which PNGs.** Served as `image/png`, and a PNG by their own bytes too.
  32 KB or more, since below that the most a format change saves is a few KB.
  Still, not animated: an APNG is found by its `acTL` chunk
  (`@tiro/shared/images`, which the site's resized copies share), because
  libvips would keep only its first frame. 8 bits a channel, since WebP holds
  no more. Upright by any EXIF orientation it carries, which WebP output
  would drop. No side over 16,383 px, WebP's limit.
- **Exact.** sharp's lossless WebP, with `exact` so that even the colour
  under transparent pixels is kept, which measured no larger. The ICC profile
  goes with the pixels, and their values are stored unconverted
  (`ignoreIcc` with `keepIccProfile`), so a Display P3 screenshot stays P3.
  The profile is checked on the WebP itself, and one that did not come
  through byte for byte keeps the PNG. libvips attaches a profile only where
  it fits the output, and WebP holds only RGB, so a grayscale PNG's gray
  profile is dropped. Its values become RGB and would be read as sRGB.
- **Kept only when it pays.** A WebP that is not at least a fifth smaller is
  not kept, the bar ADR 0049 uses for the site's copies.
- **Never costs the download.** If sharp will not load, every new PNG is
  stored as it came, and the stage says so once. If one encode fails, that
  PNG is stored as it came, and the stage names it. Either way the image is
  local and the article goes on.
- **Inside the deadline.** With under a second left, the PNG is stored as
  it came. An encode gets the whole seconds left through sharp's own
  `timeout`, counted once sharp has loaded and the header has been read, so
  those take their share first. sharp's timeout is what ends the work, but
  it is checked only at points in it. On the vault's slowest PNG it fired a
  tenth of a second late. A 114 MB PNG that was slow to decode ran through a
  one-second timeout to finish at nearly two, no sooner than with none. So
  the stage also stops waiting at its deadline, for the whole conversion,
  loading sharp included, and stores the PNG. What it stopped waiting for
  ends on its own: an encode at its timeout, and a conversion that had not
  reached its encode on finding no second left.
- **Forward only.** Nothing the vault already holds is converted. A
  reprocess leaves `./assets/<hash>.png` alone, because the stage downloads
  only hotlinks. A re-clip does download its images again, but an image the
  article already holds as `<hash>.png` stays a PNG. Converting it then
  would add the WebP to history beside the PNG, saving nothing, and would
  move an address that a collection's `cover:` may name. Two covers did
  when this was written.
- **And a WebP stays a WebP.** On a re-clip, an image the article holds as
  `<hash>.webp` is stored as WebP again whenever WebP can hold its new bytes
  exactly, in no more bytes than were downloaded, however little that saves.
  The 32 KB floor and the fifth are about whether converting pays, and
  keeping its address pays for itself. Otherwise, a sharp upgrade could tip
  an image just under the bar and move it. The download stays the bound,
  because lossless WebP is not bounded by its PNG (see Measured). A larger
  file would grow the vault, and could pass the 20 MiB the site serves
  (`MAX_SERVED_ASSET_BYTES`), which then leaves it out. One no larger than
  its PNG is served wherever the PNG would be. When the conversion cannot
  run (no sharp, under a second left, an encode that failed or ran out of
  time), the stored WebP is kept as it is. Only new bytes that WebP cannot
  hold, or holds in more bytes, make it a PNG. The same bytes saved at least
  a fifth when the image was first stored, so that means the source
  changed. A cover then falls back, as it does whenever a re-clip
  changes an image's source. Keeping the stored file trades the newest bytes
  for the address: when the source did change and the conversion could not
  run, the vault keeps the earlier download until a later re-clip. A changed
  source and a failed conversion together are rare, and the same image at
  the same address is by far the common case.

The clipper is unchanged. It never downloads an article's images, and the
pictures it makes itself, figure captures and saved-site screenshots, are
WebP already.

## Measured

Against the vault on 2026-12-12:

- A sample of 108 PNGs, 59 MB: lossless WebP was 41% smaller, lossy WebP at
  quality 80 was 85% smaller.
- Every PNG through the rule above: 630 of the 910 would be stored as WebP,
  going from 296 MB to 165 MB (44% less). The other 280, 46 MB, would stay
  PNGs. All PNG bytes would go from 342 MB to 211 MB (38% less). PNG was 57%
  of the image bytes, so new images would take about a fifth less room.
- Stored values were compared with no colour conversion on either side, and
  all 630 were identical. So was every ICC profile. No encode failed. The
  slowest took 6 s and the average under half a second. Checking the whole
  vault, encodes and comparisons, took 4 minutes on a laptop. Splicing a P3
  profile onto values at the edge of P3's gamut, where a conversion to sRGB
  and back would clip, also came back exact.
- With no floor and no bar, as a re-clip of a held WebP converts: 2 of the
  910 came out larger as lossless WebP, by up to a tenth (833 KB to 912 KB),
  and 124 more saved under a fifth. The largest WebP of any was 2.95 MiB.
  The review of the re-clip rule reported a synthetic 8.84 MiB PNG whose
  WebP was 25.66 MiB. No picture built here to try that grew at all.
- Grayscale: 19 of the 910 PNGs are one gray channel, with or without
  alpha, and one of them carries a profile. That one saves 1% and so stays a
  PNG anyway, which is why comparing every profile above found nothing. The
  review of this change found the gray profile dropped, and a test now holds
  it.
- Colour chunks: 210 of the 910 PNGs carry an ICC profile, and 53 an sRGB
  chunk. Every `gAMA` not overridden by one of those is 1/2.2, and every `cHRM`
  names sRGB's primaries. Dropping them changes nothing that an untagged WebP
  does not already mean. No PNG carries an EXIF orientation other than
  upright.

## Rejected

- **Lossy WebP in the vault.** It saves twice as much, but it replaces the
  archive's original with a lossy copy for good, which is ADR 0049's reason,
  and the site already serves lossy copies.
- **Converting the images the vault already holds.** The vault is a git
  repository, so the originals stay in its history. Converting them in place
  adds the copies and removes nothing from the pack. Getting the space back
  needs a history rewrite and a force-push, which every clone, the job's host
  included, would have to re-clone. And the history would no longer record
  what was committed when. Not worth about 130 MB.
- **Converting in the clipper.** It does not download article images.
- **JPEG and GIF.** JPEG has no lossless route into a smaller WebP, so
  converting it is the lossy case above. GIF stays as ADR 0049 leaves it:
  most are animations, and converting an animation is a decision of its own.
- **Git LFS.** It trades the repository's size for a separate storage quota,
  and every checkout, the job's and the deploy's, would have to fetch from it.

## Consequences

- New PNG assets are `.webp`, and the vault holds both kinds side by side.
  Everything that reads assets already treats WebP as it treats PNG: the
  processor's ownership check before pruning, the site's resized copies (a
  WebP over 300 KB or wider than 1600 px still gets one), collection covers,
  and list thumbnails.
- A collection's link preview skips WebP covers (`CARD_EXT`, from Facebook's
  list of card formats), so a collection whose covers are all converted PNGs
  previews with the site's own card. Article pages always use the site's
  card.
- A PNG's other chunks are dropped: text, EXIF, `gAMA`, `cHRM`. Only the
  colour chunks could change how a picture looks, and none in the vault
  says anything sRGB does not.
- A host without sharp stores a new PNG as `.png`, where a host with it
  would store `.webp`. Both are valid, and the PNG stays one on a later
  re-clip, as any PNG an article holds does. A WebP a re-clip finds stays
  one on such a host, kept as it is.
- A failed run can still change an image's format. A run that fails after
  its downloads rolls them back against the body on disk. After a re-clip
  that body is hotlinked, so the image the article held is removed too,
  and the next run stores it as if new. An old PNG then becomes a WebP. A
  WebP comes back as the same `.webp`, except where that run cannot
  convert, and then it becomes a PNG. A cover naming the old file falls
  back, as it already does whenever a re-clip changes an image's source.
- A translation is not lost when a picture moves from `.png` to `.webp`.
  Checkpoints are keyed with addresses set aside (ADR 0054), so the block
  keeps its translation.
- `sharp` becomes a direct dependency of the processor. Both hosts already
  installed it: `bun install --frozen-lockfile` at the repo root installs the
  site's.
