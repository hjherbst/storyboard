=== Storyboards ===
Contributors: strgl
Tags: storyboard, video, shotlist, production
Requires at least: 6.0
Tested up to: 6.8
Requires PHP: 8.0
Stable tag: 1.0.66
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Mobile-first storyboards for video production. Collect shots, scripts, and reference photos.

== Description ==

Storyboards helps you plan videos on your phone:

* Create boards with 16:9 or 9:16 aspect ratio
* Add scenes with optional photo, duration, description, and script
* Label scenes as A-Roll, B-Roll, or Voiceover
* Reorder scenes in a shot list
* Bulk-select and delete scenes
* Filmstrip timeline with playhead, preview player, and colored A/B/audio lanes
* Record voiceovers (max 20s) on two audio tracks

Open the app from the Admin Bar → **Storyboards**, or visit `/storyboards/` while logged in as an administrator.

Images are compressed in the browser (WebP, max 420px longest edge, target ≤ 70KB) before upload.

== Installation ==

1. Upload the `storyboards` folder to `/wp-content/plugins/` (or install `storyboards.zip` from GitHub Releases)
2. Activate the plugin through the Plugins screen
3. Open **Storyboards** from the Admin Bar

Updates are delivered from GitHub Releases (https://github.com/hjherbst/storyboard/releases).

== Changelog ==

= 1.0.66 =
* Board total now sums all scenes except voiceover (A- and B-roll, placed on the timeline or not); also in the overview and dashboard widget
* Script view: description editable inline; swipe between script and description on narrow screens
* Script view: choose A-roll or B-roll per scene from a menu
* Scene color orange replaced by pink (existing orange scenes are converted on upgrade)
* Visitors opening a board that is not public see a clear message with a link to the boards overview
* Database schema 7

= 1.0.65 =
* Script view: scene colors (8 colors) to mark scenes at the same location, with a color stripe per row
* Select mode: color several scenes at once
* Script view: filter scenes by color
* "Copy as JSON" includes the scene color
* Database schema 6: new `color` column on scenes (added automatically on upgrade)

= 1.0.64 =
* Scene duration follows the script length (0.2 s precision) until changed manually (details field or timeline trim)
* Existing scenes with a script are recalculated once on upgrade
* Scene details: script above description
* Script view: "Copy script" menu with plain text or JSON (scene ids, image URLs) for AI context
* Mobile: view switch (Board, Script, Timeline) as a dropdown
* Removed "Sort by timeline"
* Cover image panel: padding fixed

= 1.0.63 =
* Space bar toggles timeline play/pause from any focus state
* Export, REST and activation updates; timeline and app CSS refinements

= 1.0.62 =
* Script view with inline edit, speak estimate, copy, and reorder
* Insert scenes between shots in Board, Script, and Timeline (ripple later clips)
* Board cover images on overview tiles
* Dashboard widget: show private boards, pin to top

= 1.0.59 =
* Board nav label: All (was Back)

= 1.0.58 =
* Rename boards via title tap or board menu

= 1.0.57 =
* Header: text back link beside menu; Done stays right; List → Board; playhead #1f1f1f

= 1.0.56 =
* Timeline playhead: squared control; tap gutter before 0s to play from start

= 1.0.55 =
* Mobile: disable page pinch-zoom; timeline keeps custom zoom

= 1.0.54 =
* Mobile timeline: pinch-to-zoom seconds width (ctrl/cmd+wheel on desktop)

= 1.0.53 =
* Fix FCP crash on media import: stills as <video> (not asset-clip), spine A-roll

= 1.0.52 =
* FCP media export: convert WebM voiceovers to WAV (FCP-compatible)

= 1.0.51 =
* Final Cut export with media ZIP (oriented JPEGs + audio)

= 1.0.50 =
* Mobile list: two scene columns; two-row board header
* Fix cached api.js so voiceover upload works on Safari/iPhone
* Structure export for Premiere and Final Cut (XML placeholders)

= 1.0.49 =
* Filmstrip timeline with playhead, preview player, and flat lane design
* Two audio tracks with mic recording, waveforms, rename/delete sidebar
* Draggable B-roll and audio clips; A-roll duration defines board length
* Color-coded A/B/audio clips with clear start/end edges
* Compact board header with options menu; remove AI/assistant features

= 1.0.27 =
* Board back button always returns to the boards overview

= 1.0.26 =
* Remove admin setting; public boards controlled only via frontend toggle

= 1.0.25 =
* Public board control is a header toggle next to Delete

= 1.0.24 =
* Optional public read-only board links (Settings → Storyboards)

= 1.0.23 =
* Block video uploads; storyboard photos are JPEG/PNG/WebP only

= 1.0.22 =
* Scene photos: pick from WP media library; camera capture on mobile

= 1.0.21 =
* Remove leftover New board FAB styles and bottom spacing

= 1.0.20 =
* Boards overview: New board as plus tile in the grid

= 1.0.19 =
* Always noindex /storyboards/; board URLs use the board name slug

= 1.0.18 =
* Add scene is a tile with plus icon instead of a FAB

= 1.0.17 =
* Desktop: click outside modal closes it; cancel buttons removed from sheets

= 1.0.16 =
* Scene photo full-width in modal; change/remove as icon actions

= 1.0.15 =
* Scene title is edited in the modal heading; separate title field removed

= 1.0.14 =
* Scene modal: small input text, wider Duration, more vertical padding

= 1.0.13 =
* Scene overview descriptions use theme small font size

= 1.0.12 =
* Scene titles use h4

= 1.0.11 =
* 6px radius on inputs, images, and grid tiles

= 1.0.10 =
* Swipe or tap to move between scenes in the editor; clearer text field surfaces

= 1.0.9 =
* Fix serif fallback: stop overriding theme body font with inherit

= 1.0.8 =
* Inherit theme typography; remove boxed/colored form chrome

= 1.0.7 =
* Cleaner UI with less rounding; editors as full-height right sidecar

= 1.0.6 =
* Board overview as aspect-ratio tiles; delete removed from overview

= 1.0.5 =
* Light theme-aware UI; scene tiles in a wide grid (image top, badges on image)

= 1.0.4 =
* Board overview shows scene count and total duration per board

= 1.0.3 =
* Board delete requires typing a random 4-digit code (fixes accidental one-tap delete)

= 1.0.2 =
* Clear in-app confirmation before deleting a storyboard (title + scene count warning)

= 1.0.1 =
* Prevent accidental loss of unsaved board/scene drafts (no overlay dismiss, confirm discard, keep form state across photo pick, handle browser back)

= 1.0.0 =
* Initial free MVP: boards, scenes, client WebP compression, list/timeline views, premium stubs
