# dot-screen

dot-screen draws a picture, a video, any animation or text as a grid of tiny
single-colour circles, on a canvas or as SVG. The picture is reduced to brightness, and
each circle shows the brightness at its place by its size, its opacity, or by
being on or off. The dots are one colour, or can take the picture's colours.

It is one plain JavaScript module with no dependencies. It needs only a
`<canvas>` or `<svg>` element, so it works in a bare HTML page and inside
React, Vue, Svelte or any other framework.

The same engine also builds whole web pages: `dot-ui` is a set of components
that draw a page in dots, and `dot-site` builds a one-page app from a JSON
file. See [Whole pages](#whole-pages).

## Install

```sh
npm install dot-screen
```

```js
import { dotScreen } from 'dot-screen';
import 'dot-screen/element'; // only for the <dot-screen> HTML element
```

With no build step, import it straight from a CDN in a page:

```html
<script type="module">
  import { dotScreen } from 'https://cdn.jsdelivr.net/npm/dot-screen@0.4/src/dot-screen.js';
</script>
```

## Try it

Live: [a site made of dots, built from one JSON file](https://jonibach.github.io/dot-screen/),
[examples, with games of Snake and Bubbles](https://jonibach.github.io/dot-screen/examples/),
[the picture and video demo](https://jonibach.github.io/dot-screen/demo/) and
[the HTML element](https://jonibach.github.io/dot-screen/demo/element.html).

To run it yourself:

```sh
npm run demo        # then open http://127.0.0.1:8080/demo/
                    # and http://127.0.0.1:8080/demo/element.html
                    # and http://127.0.0.1:8080/demo/site.html
```

The demo starts with a generated animation. Open or drop in an image, a GIF or
a video, turn on the webcam, or type in the text box, and change the shading,
grid and tone live.

## Use it

```html
<canvas id="screen" style="width: 100%; height: 400px"></canvas>
<video id="clip" src="clip.mp4" muted loop autoplay playsinline></video>

<script type="module">
  import { dotScreen } from 'dot-screen';

  const screen = dotScreen(document.getElementById('screen'), {
    source: document.getElementById('clip'),
    cell: 5,
    mode: 'size',
  });

  screen.set({ mode: 'dither', color: '#7CFC9A' }); // change anything later
</script>
```

Give the canvas a size in CSS. dot-screen matches the canvas bitmap to that
size and to the display's pixel ratio, and follows it when it changes.

### As an HTML element

Load the element module once and the `<dot-screen>` element works in any HTML,
with no script of your own:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/dot-screen@0.4/src/dot-screen-element.js"></script>

<dot-screen src="clip.mp4" mode="size" cell="5"></dot-screen>
<dot-screen for="my-video" mode="dither" color="#7CFC9A"></dot-screen>
```

The element is a block 16:9 box by default; size it with CSS like any other.
Its picture comes from one of:

| Attribute or property | Picture |
|---|---|
| `src="url"` | an image, GIF or video to load |
| `for="id"` | an `<img>`, `<video>` or `<canvas>` already in the page |
| `webcam` | the camera |
| `text="words"` | text in the dot matrix font; with a picture too, it is laid over the picture (see Text) |
| `element.source = …` | anything in the Sources table below, set from script |

Every option in the Options table is an attribute of the same name, with
`dotSize` and `pixelRatio` written `dot-size` and `pixel-ratio`. `invert` and
`preserve` are on when present. `background="none"` gives a transparent screen.
`renderer="svg"` draws with SVG circles instead of a canvas.
The element fires `load` when its picture is ready and `error` when it cannot
be loaded, and `element.screen` is the object described under Methods.
`demo/element.html` shows four of them side by side.

### Text

`textSource` prints text in a dot matrix font: 5 × 7 dots a character, with
tails on g, j, p, q and y as a 9-pin printer has. Every font pixel is exactly
one dot of the screen, so small text stays sharp. A character takes 6 dots
across and a line takes 10 down, so a screen 600 CSS pixels wide with `cell: 2`
holds 49 characters a line.

```js
import { dotScreen, textSource } from 'dot-screen';

const text = textSource({ text: 'Hello', speed: 30, cursor: true });
dotScreen(canvas, { source: text, cell: 2 });

text.text = 'Hello again';     // replace it; with a speed, only the new part prints
text.print('\nAnother line');  // or add to the end
```

Text can be the whole screen, as above, or part of a picture. Give it as the
`overlay` and it is set into the picture's own dots:

```js
const caption = textSource({ text: 'Loch Ness, 1934', align: 'center', valign: 'bottom' });
dotScreen(canvas, { source: photo, overlay: caption });
```

The letters are full dots whatever the picture, the tone options and `invert`
do, so they read the same on a dark screen and on paper. `backdrop` keeps the
picture's dots away from them.

To follow a text box as someone types:

```js
input.addEventListener('input', () => (text.text = input.value));
```

| Option | Default | Meaning |
|---|---|---|
| `text` | `''` | the words; line breaks are kept |
| `scale` | `1` | dots per font pixel; 2 doubles the size of the text |
| `speed` | `0` | characters printed per second; 0 shows the text at once |
| `align` | `'left'` | `'left'`, `'center'` or `'right'` |
| `valign` | `'top'` | `'top'`, `'middle'` or `'bottom'` |
| `backdrop` | `'outline'` | over a picture: `'outline'` clears a margin round each letter, `'box'` clears a block behind each line, `'none'` leaves the picture alone |
| `margin` | `null` | how many dots the backdrop clears round the text; `null` means `scale + 1` |
| `wrap` | `true` | break lines between words to fit the screen |
| `follow` | `true` | when the text is longer than the screen, show the end of it |
| `cursor` | `false` | a blinking block after the last printed character |
| `padding` | `2` | dots left empty round the edge |
| `letterSpacing` | `1` | font pixels between characters |
| `lineSpacing` | `3` | font pixels between lines |

`text.set({ … })` changes options, `text.restart()` prints again from the
start, and `text.printed`, `text.printing` and `text.lines` report progress.

The font covers the 95 printable ASCII characters. Accented letters print
without the accent, curly quotes and long dashes print as plain ones, and
anything else prints as a box.

With the HTML element: `<dot-screen text="Hello" text-speed="30" text-cursor
cell="2">`, plus `text-scale`, `text-align`, `text-valign`, `text-backdrop` and `text-margin`.
Changing the `text` attribute updates the screen. With a picture as well, as in
`<dot-screen src="photo.jpg" text="Loch Ness, 1934" text-valign="bottom">`, the
text is laid over it.

### Overlays

`overlay` takes any source, or a list of them, not only text. Each is laid
over the picture dot for dot: its solid white pixels are full dots, its solid
black pixels are no dot, greys are shaded as the picture is, and its clear
pixels let the picture through. A part-clear pixel is mixed with what is under
it. A logo with a transparent background works as it is. Later overlays in a list lie over earlier ones.

```js
dotScreen(canvas, { source: video, overlay: [logoImage, caption] });
```

An overlay that is not the size of the grid is scaled to fit inside it. A
source's `frame(now, grid)` is told when it is being used as an overlay by
`grid.overlay`.

### SVG

There are two ways to get SVG, where every dot is a `<circle>`.

**Save any screen as an SVG file.** `screen.toSVG()` returns the dots as they
are at that moment as SVG text, whatever the screen is drawn with. Dots of
size zero are left out, and the units are CSS pixels. This is the way to take
a frame to print, a plotter or a drawing program:

```js
const file = new Blob([screen.toSVG()], { type: 'image/svg+xml' });
```

Give it a real size for something to be printed, cut or engraved, such as a
business card or a coaster:

```js
screen.toSVG({ width: 85, unit: 'mm' });                    // 85 mm wide; the height follows
screen.toSVG({ width: 100, unit: 'mm', background: false }); // the dots alone
```

The units are `mm`, `cm`, `in`, `pt` and `pc`. The demo has a Size choice
(business card, coaster, A6, A4 or your own in millimetres) with the spacing
of the dots in millimetres, a round shape, and a hairline to cut along.

For a piece that is not a rectangle, the `mask` option takes a source that
says where dots may be: where it is clear or dark there is no dot at all, not
even the smallest. The demo's round coaster uses one.

**Draw live into an `<svg>`.** Give `dotScreen` an `<svg>` element instead of
a canvas, and it keeps one `<circle>` per grid cell, writing only the radii and
opacities that change:

```html
<svg id="screen" style="width: 100%; height: 400px"></svg>
<script type="module">
  import { dotScreen } from 'dot-screen';
  dotScreen(document.getElementById('screen'), { source: myVideo, cell: 12 });
</script>
```

The circles can then be styled with CSS and inspected like any other element.
Every dot is an element, so live SVG suits a few thousand dots; use a canvas
for more (see Speed).

### Sources

| Source | How |
|---|---|
| Image | an `<img>` element or an `ImageBitmap` |
| Video | a `<video>` element; it redraws every display frame |
| Webcam | `await webcamSource()` |
| GIF, animated WebP or PNG | `await loadSource(urlOrFile)` |
| Another canvas | pass the canvas; it redraws every display frame |
| Text | `textSource({ text })` (see Text) |
| Your own animation | any object with a `frame(now, grid)` method that returns one of the above |

`frame` is given the time and the grid size, `{ cols, rows, overlay }`. A picture of
exactly that many pixels is shown one pixel per dot, with no scaling, which is
how the text stays sharp.

`loadSource(urlOrFile)` picks the right kind from a URL, a `File` or a `Blob`.
Sources it makes have a `close()` method to free them.

Pictures and videos from another site need CORS headers and the `crossorigin`
attribute, because the browser will not let a page read their pixels otherwise.

### Options

| Option | Default | Meaning |
|---|---|---|
| `source` | `null` | what to show (see above) |
| `overlay` | `null` | a source, or a list of them, laid over the picture (see Overlays) |
| `mask` | `null` | a source; where it is clear or dark there is no dot at all (see SVG) |
| `cell` | `6` | distance between dot centres, in CSS pixels |
| `dotSize` | `0.9` | largest dot diameter as a fraction of `cell`; above 1 the dots merge (up to 2) |
| `mode` | `'size'` | how brightness is shown (see below) |
| `minSize` | `0` | smallest dot, as a fraction of the largest (see Limits) |
| `maxSize` | `1` | largest dot, as a fraction of `dotSize` |
| `minOpacity` | `0` | faintest dot in the `'opacity'` mode |
| `maxOpacity` | `1` | strongest dot |
| `transition` | `0` | milliseconds a dot takes to reach a new size or opacity (see Transition) |
| `layout` | `'square'` | `'square'` or `'hex'` (every other row shifted half a cell) |
| `color` | `'#ffffff'` | dot colour, any CSS colour |
| `colorMode` | `'mono'` | `'mono'`: every dot is `color`; `'picture'`: each dot takes the picture's colour (see Colour) |
| `background` | `'#000000'` | any CSS colour, or `null` for a transparent canvas |
| `invert` | `false` | `true` puts the dots on the dark parts of the picture |
| `brightness` | `0` | added to the brightness, from -1 to 1 |
| `contrast` | `1` | contrast multiplier around mid grey |
| `gamma` | `1` | above 1 darkens the mid tones, below 1 lightens them |
| `threshold` | `0.5` | cut-off for the `'threshold'` mode |
| `fit` | `'cover'` | `'cover'`, `'contain'` or `'fill'`, as in CSS `object-fit` |
| `fps` | `0` | frame rate cap for moving sources; 0 means every display frame |
| `animate` | `'auto'` | `'auto'` redraws moving sources only; `true` or `false` forces it |
| `pixelRatio` | `0` | 0 uses the device's pixel ratio |
| `autoSize` | `true` | match the canvas bitmap to its CSS size |
| `renderer` | `'auto'` | `'webgl'`, `'2d'`, or `'auto'` (WebGL where there is one) |
| `preserve` | `false` | WebGL only: keep the picture readable for `canvas.toDataURL()` |

`renderer` and `preserve` are fixed when the screen is made.

For dark dots on paper, as in print: `{ color: '#111', background: '#f4efe6', invert: true }`.

### Shading modes

| Mode | Each dot is |
|---|---|
| `'size'` | larger where the picture is brighter (a halftone); the dot's area follows brightness |
| `'opacity'` | full size, and more opaque where the picture is brighter (an LED panel) |
| `'dither'` | fully on or off, in a fixed pattern that keeps the grey levels (a flip-dot display) |
| `'threshold'` | fully on where brightness passes `threshold`, otherwise off |
| a function | whatever you return |

A function receives `(brightness, col, row)`, with brightness from 0 to 1 after
the tone options, and returns a size from 0 to 1 or `{ size, alpha }`:

```js
dotScreen(canvas, {
  source,
  mode: (v, col, row) => ({ size: v > 0.5 ? 1 : 0.4, alpha: v }),
});
```

### Limits

By default a black part of the picture has no dot at all. Raise a minimum and
every dot of the grid always shows, at its smallest or faintest:

```js
dotScreen(canvas, { source, mode: 'size', minSize: 0.25 });       // never smaller than a quarter
dotScreen(canvas, { source, mode: 'dither', minSize: 0.3 });      // off dots are small, not missing
dotScreen(canvas, { source, mode: 'opacity', minOpacity: 0.15 }); // unlit dots glow faintly
```

| Mode | Brightness moves | Fixed at |
|---|---|---|
| `'size'`, `'dither'`, `'threshold'` | the size, from `minSize` to `maxSize` | `maxOpacity` |
| `'opacity'` | the opacity, from `minOpacity` to `maxOpacity` | `maxSize` |

All four run from 0 to 1. Parts of the screen with no picture, such as the
margins of `fit: 'contain'`, show the smallest dot too, so the grid stays even.
A function given as the `mode` returns its own sizes and is not limited. With
the HTML element they are `min-size`, `max-size`, `min-opacity` and
`max-opacity`.

### Transition

By default a dot changes at once. With `transition` each dot takes that many
milliseconds to reach its new size or opacity, easing towards it, so movement
leaves a soft trail, like the slow glow of an old display:

```js
dotScreen(canvas, { source: video, transition: 150 });
```

Around 100 to 200 softens video and scrolling; 500 and more is a long smear. A
still picture keeps drawing until its dots have arrived, and `screen.settling`
is true while they are on their way. With the HTML elements it is
`transition="150"`, on `<dot-screen>` and on `<dot-page>`, where it softens
scrolling, most of all with `grid="window"`.

### Colour

With `colorMode: 'picture'` each dot takes the colour of the picture at its
place, while the shading mode still sets its size or opacity from brightness:

```js
dotScreen(canvas, { source: video, colorMode: 'picture' });
```

- On a dark screen the colour is given at full strength, because the dot's
  size already shows how bright the picture is: a dark red is a small dot of
  pure red. Grey and white have no colour of their own, so they take the
  `color` option.
- With `invert`, for dark dots on paper, each dot keeps the picture's own
  colour.
- White or grey in an overlay, such as text, takes the `color` option; a
  coloured overlay keeps its colours.

It works with every renderer and in `toSVG()`. With the HTML element it is
`color-mode="picture"`. The Canvas 2D fallback draws coloured dots one at a
time, which is slower than its single-colour drawing.

### Methods

| Method | Does |
|---|---|
| `set(options)` | changes the options given and redraws |
| `setSource(source)` | swaps the source |
| `render()` | draws one frame now |
| `start()` / `stop()` | starts or stops redrawing every frame |
| `destroy()` | stops and frees everything |
| `toSVG(options)` | returns the current dots as the text of an SVG file, at a real size if asked (see SVG) |
| `grid` | `{ cols, rows, dots }` for the current size |
| `running`, `renderer`, `options`, `element` | the current state |

## Whole pages

There are three layers, and each works without the one above it:

| Layer | Import | What it is |
|---|---|---|
| Engine | `dot-screen` | turns any picture into a grid of circles (everything above) |
| Components | `dot-screen/ui` | custom elements that draw a page in dots |
| Constructor | `dot-screen/site` | builds those components from JSON |

All of it is plain JavaScript with no dependencies and no build step. The
components are custom elements, the browser's own component system, so they
work in a bare HTML page and inside any framework.

### Components

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/dot-screen@0.4/src/dot-ui.js"></script>

<dot-page theme="paper" pitch="3" pitch-narrow="2">
  <dot-heading>Loch Ness Tours</dot-heading>
  <dot-image src="loch.jpg" alt="The loch at sunset"></dot-image>
  <dot-text>Daily sailings from Fort Augustus.</dot-text>
  <dot-button href="#book">Book</dot-button>
</dot-page>
```

The page stays ordinary HTML. The browser lays it out with your CSS, links
and buttons are real ones that work with the keyboard, and the words stay in
the page for screen readers and search engines. What you see is drawn by one
dot screen that covers the window. Every component paints into the same grid,
which is fixed to the document, so the dots line up across the page and scroll
with it.

| Element | Attributes | Is |
|---|---|---|
| `<dot-page>` | `theme`, `pitch`, `pitch-narrow`, `grid`, `transition`, `cursor`, `scrollbar`, `motion`, `contrast`, `color`, `paper`, `mode`, `color-mode`, `dot-size`, `min-size`, `invert` | the root: it owns the screen and the theme |
| `<dot-heading>` | `level`, and those of `<dot-text>` | a heading; levels 1 to 3 are set larger |
| `<dot-text>` | `scale`, `align`, `speed`, `cursor`, `backdrop`, `margin` | a block of text; a blank line starts a paragraph |
| `<dot-image>` | `src`, `alt`, `ratio`, `fit` | a picture, or a video if `src` is one |
| `<dot-button>` | `href`, `target`, `scale`, `current`, `disabled` | a button, or with `href` a link; it fills on hover and focus |
| `<dot-rule>` | `dashed`, `weight` | a line across |
| `<dot-panel>` | `dashed` | a box with a border of dots |
| `<dot-row>` | `gap` | its children side by side, wrapping on narrow screens |
| `<dot-spacer>` | `size` | empty space, in dots |
| `<dot-backdrop>` | `src`, `pattern`, `strength`, `fit` | a picture, video or drifting pattern behind the whole page; put it first |
| `<dot-quote>` | those of `<dot-text>` | text set in from a bar down its left |
| `<dot-list>` | `ordered`, `scale` | a list; each child element is an item |
| `<dot-badge>` | | a short label on a solid block |
| `<dot-input>` | `name`, `value`, `label`, `placeholder`, `type`, `required`, `disabled` | a one-line text field |
| `<dot-check>` | `name`, `checked`, `switch`, `disabled` | a tick box, or a sliding switch |
| `<dot-progress>` | `value`, `max` | a progress bar; with no value it shows work going on |
| `<dot-details>` | `summary`, `open` | a heading that opens and closes what is under it |
| `<dot-chart>` | `values`, `labels`, `type`, `alt`, `ratio` | a bar or line chart |
| `<dot-table>` | | a table: put a real `<table>` inside; numbers line up on the right |
| `<dot-tabs>`, `<dot-tab>` | `selected`; `label` on each tab | a strip of tabs, one panel shown at a time |
| `<dot-select>` | `name`, `label`, `value`, `disabled` | a drop-down choice; put `<option>` elements inside |
| `<dot-radio>` | `name`, `label`, `value`, `disabled` | one choice from a few, all shown; `<option>` elements inside |
| `<dot-slider>` | `name`, `label`, `min`, `max`, `step`, `value`, `disabled` | a number picked by sliding |
| `<dot-textarea>` | `name`, `label`, `value`, `placeholder`, `rows`, `required`, `disabled` | a text field of several lines |
| `<dot-icon>` | `name`, `scale`, `label` | a small picture, seven dots square |
| `<dot-alert>` | `kind` (info, warning, ok), and those of `<dot-text>` | a notice with an icon beside it |
| `<dot-card>` | `src`, `alt`, `ratio`, `heading` | a box with a picture across the top, a heading, and what you put inside |
| `<dot-header>` | `heading`, `href` | the bar at the top: the site's name and its links, which fold behind a menu button on a narrow screen |
| `<dot-footer>` | | the foot of a page, under a dotted line |
| `<dot-dialog>` | `heading`, `open` | a box over the page, which dims by losing every other dot; `show()`, `close()`, the Escape key and its own button work it |
| `<dot-toast>` | `time` | a short message at the foot of the window that goes away; `page.toast('Saved')` makes one |
| `<dot-grid>` | `min`, `gap` | its children in equal columns, as many as fit |
| `<dot-code>` | | text kept line for line, in a dotted box |
| `<dot-ticker>` | `speed`, `scale` | one line of text that travels across; it stands still if the device asks for less motion |
| `<dot-avatar>` | `src`, `alt`, `name`, `size` | a person, as a round picture or their initials |
| `<dot-skeleton>` | `lines`, `ratio` | a grey stand-in while something loads |
| `<dot-stat>` | `value`, `label` | a large figure with a small label |
| `<dot-countdown>` | `to`, `scale` | the time left until a moment; sends `done` |
| `<dot-breadcrumb>` | | a trail of links: `<a>` elements for the steps, a `<span>` for the page |
| `<dot-pagination>` | `page`, `pages`, `name` | the way through a run of pages; sends `change` |
| `<dot-carousel>` | `selected`, `auto` | its children one at a time, with buttons, marks and swiping |
| `<dot-menu>` | `label` | a button that drops a list of `<dot-button>`s |
| `<dot-split>` | `side`, `main`, `gap` | a narrow side column beside a main one; they stack when there is no room |
| `<dot-file>` | `name`, `label`, `accept`, `multiple`, `required`, `disabled` | a field for choosing a file; `files` is what was chosen |
| `<dot-video>` | `src`, `alt`, `ratio`, `fit`, `autoplay`, `loop` | a video with play, position, time and sound controls |
| `<dot-visualiser>` | `src`, `for`, `bars` | sound as bars that rise and fall; `src` plays a file with its own button, `for` follows another element |

**Shading and colour of one picture.** The page has one shading and colour
setting, and a picture can differ from it. On `<dot-image>`, `<dot-card>`,
`<dot-backdrop>`, `<dot-avatar>` and `<dot-video>`, `color-mode="picture"`
shows that picture in colour on a one-colour page, `color-mode="mono"` shows
it in the dot colour on a colour page, and `mode="dither"` or
`mode="threshold"` draws it with every dot fully on or off. A dithered or
thresholded picture is in one colour.

**Headings are bold.** `weight="bold"` thickens the strokes of any text at
scale 2 and above; headings have it unless given `weight="normal"`.

**Rules on fields.** `<dot-input>` takes `required`, `pattern`, `min`, `max`,
`minlength` and `maxlength`, and types `date`, `time`, `month`, `week` and
`datetime-local`, which open the browser's own picker. `<dot-select>`,
`<dot-textarea>` and `<dot-file>` take `required`. A value that breaks a rule
shows the browser's own message under the field once the field has been left,
and stops a `<form>` being sent. `field.check()` shows it at once and returns
whether the value is good; `error="…"` shows a message of your own.

Any component can have a `tip` attribute: a short note the page shows beside
it when it is pointed at or has the keyboard. A `<dot-button>` takes an `icon`
before its label, or alone with a `label` for screen readers.

The icons are `arrow-right`, `arrow-left`, `arrow-up`, `arrow-down`,
`chevron-right`, `chevron-left`, `chevron-down`, `chevron-up`, `check`,
`cross`, `plus`, `minus`, `menu`, `search`, `heart`, `star`, `home`, `user`,
`mail`, `info`, `warning`, `play`, `pause`, `external`, `download` and `clock`.
Add your own to the `icons` object as seven strings of seven characters:

```js
import { icons } from 'dot-screen/ui';
icons.box = ['#######', '#.....#', '#.....#', '#.....#', '#.....#', '#.....#', '#######'];
```

Components can be used inside the shadow root of a web component of your own:
they find their `<dot-page>` through it.

Inside `<dot-text>`, `<dot-heading>` and `<dot-quote>`, an `<a href>` is a
link: it is underlined, fills when pointed at or focused, and can be clicked or
followed from the keyboard. `<b>`, `<strong>`, `<em>`, `<i>` and `<mark>` are
emphasis, shown with dots and gaps swapped:

```html
<dot-text>Sailings are <strong>daily</strong>; see <a href="#/times">the times</a>.</dot-text>
```

The form fields hold the browser's real controls, so typing, pasting, a
phone's keyboard, its own list for a select, dragging a slider and the tab and
arrow keys all work, and inside a `<form>` they are sent with it under their
`name`. `field.value` (and `check.checked`) read and set them, and they send
`change` events.

The themes are `led` (white on black), `paper` (ink on cream), `amber` and
`terminal`; `color` and `paper` override their colours. `pitch-narrow` is the
pitch used on windows under 600 pixels wide. Text is set at its `scale` or the
largest size below it that fits the width, so headings shrink on a phone. In
CSS, `var(--dot)` is the pitch, for spacing in whole dots.

`grid` chooses how the page scrolls. With `grid="page"`, the default, the dots
are fixed to the document and move with it, like print on paper. With
`grid="window"` the dots are fixed to the window, as the pixels of a display
are, and never move: the page scrolls through them, each dot growing and
shrinking as the content passes, and settles onto whole dots when the
scrolling stops. In JSON it is `"theme": { "grid": "window" }`. Add
`transition="150"` and the dots take that long to change, which turns the
scroll into a soft blur of growing and shrinking dots.

The page can also draw the mouse pointer and the scroll bar in its own dots:

```html
<dot-page cursor scrollbar>
```

`cursor` hides the browser's pointer over the page and draws one in dots: an
arrow, a hand over links, buttons and fields that are pressed, and a bar over
fields that are typed in. A press sends out a ring of dots. It follows a mouse
or a pen; a finger has no pointer, so on a phone nothing changes.

`scrollbar` hides the browser's scroll bar for the window and draws a track
and thumb in dots down the right edge. With a mouse or a pen, drag the thumb,
or press the track to bring the thumb there; on a touch screen it shows where
you are and the page scrolls as usual. The wheel, the keyboard and touch are
left to the browser. It is the window's scroll bar only: a dialog or other
box that scrolls inside the page keeps the browser's.

In JSON they are `"theme": { "cursor": true, "scrollbar": true }`. Set either
to `"auto"`, or leave it out, for the browser's own.

### A snake that eats the page

For fun, and as a worked example of a component that reads what the rest of
the page has drawn:

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/dot-screen/src/dot-snake.js"></script>
<dot-snake>Eat this page</dot-snake>
```

Inside a `<dot-page>` it shows as a button. Press it and a snake sets off
across the page, eating every dot it passes over: words, pictures, buttons.
The page scrolls to follow it, so the whole page is the board. It grows as
it eats, and the game ends when it runs into itself, either side of the
window, or the top or bottom of the page. Arrow keys, W A S D or a swipe
steer; Escape or the Stop button ends it, and the page is as it was.

### A bubble shooter in the page

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/dot-screen/src/dot-bubbles.js"></script>
<dot-bubbles labels="Red, Yellow, Green, Blue, Pink"></dot-bubbles>
```

A bubble shooter drawn in the page's own dots, in colour. Bubbles come down
from the top a row at a time; aim along the dotted line, bounce shots off the
sides and the top, and pop three of a kind. Drag and let go, or point and
click; with the keyboard, tab to it, aim with the left and right arrows and
shoot with space. `labels` names the five colours in a key under the board,
and at the end the game says which was popped most. It sends an `over` event
with the score. The rules alone are `createBoard()` from the same module.

With `page` it is a button, and the game is played on the page itself:

```html
<dot-bubbles page labels="Red, Yellow, Green, Blue, Pink">Shoot this page</dot-bubbles>
```

The pack comes down from the top of the window and crushes whatever of the
page is under it. A shot tears through the words and pictures in its way, and
a bubble that falls takes out what it falls through. Escape or the Stop
button ends it, and the page is as it was.

### Accessibility

dot-ui is built to let a page meet WCAG 2.2 at level AAA. Whether a page does
meet it depends on what you put on it, and part of that only a person can
judge. This is what the library does, and how to check a page.

**Real HTML underneath.** Every link, button and field is a real one, the
words are real text, and headings are headings, so the keyboard, screen
readers, find-in-page and translation work as on any page. The dots are a
picture laid over the top, hidden from screen readers.

**Contrast.** A stroke of dots is not solid ink: the page shows between the
dots and the eye mixes the two. White dots on black still reach 13.7:1, but
dark dots on light paper, drawn apart, reach only 2.5:1 though the colours
themselves are 16:1. So the `paper` preset draws its dots larger (`dot-size`
1.15, where they begin to join), which gives 7:1 or more. For your own
colours, `dotContrast({ color, paper, dotSize })` from `dot-screen/audit`
gives the figure.

**The reader's settings.** Two attributes on `<dot-page>`, each of which
follows the reader's device setting unless you set it:

| attribute | values | what it does |
| --- | --- | --- |
| `motion` | `reduce`, `full` | `reduce` stops everything that moves by itself: text typing out, blinking cursors, tickers, busy bars, moving pictures, carousels that advance, the `transition` smear and the ring from a press. The default follows `prefers-reduced-motion`. |
| `contrast` | `more`, `normal` | `more` grows the dots until they join into solid strokes, and leaves out the faint dots of `min-size`. The default follows `prefers-contrast` and forced colours. |

Give readers the switches themselves with `data-motion="toggle"` or
`data-contrast="toggle"` on a `<dot-button>` (in JSON, `"motion": "toggle"`
or `"contrast": "toggle"` on a button). The button shows whether it is on,
says so to screen readers, and the choice is remembered on that device. A
page with anything that moves for more than five seconds needs the motion
switch to pass 2.2.2.

**Size of things to press.** Every control can be pressed over at least 44 by
44 CSS pixels, whatever the pitch: where one is drawn smaller, the area that
takes the press reaches out evenly past what is drawn. Radio choices and page
numbers are spaced so that their areas do not meet.

**Checking a page.**

```js
import { audit, auditText } from 'dot-screen/audit';

const report = audit();          // the first <dot-page>, to level AAA
console.log(auditText(report).join('\n'));
report.failures;                 // { criterion, name, level, message, elements, where }
report.manual;                   // what only a person can check
```

`audit(page, { level: 'AA' })` checks to a lower level. It checks the
contrast of the dots as drawn (1.4.3, 1.4.6, 1.4.11), the size of things to
press (2.5.5, 2.5.8), names of controls (4.1.2), text alternatives (1.1.1),
heading order (1.3.1, 2.4.10), the page's language and title (3.1.1, 2.4.2),
zooming (1.4.4), sideways scrolling (1.4.10), movement (2.2.2, 2.3.3) and
vague link text (2.4.9). The example site passes all of these in each of the
four presets, on a wide window and a phone, and its tests keep it so.

**What it cannot do for you.** A clean audit is not a statement of
conformance. Still to be judged by a person, and listed in `report.manual`:
the order things are read in, that focus can always be seen, captions and
transcripts for sound and video, the wording of links and instructions, and
reading level. Two AAA criteria are met only in part by design: the text is
real but drawn in a fixed dot font, so readers cannot choose their own font,
colours or spacing (1.4.8); `contrast="more"`, the presets and a larger
`pitch` are the adjustments on offer. And the library has not yet been tested
with people who use screen readers or switch access.

The elements are live: change an attribute or the text inside one and the page
redraws. To make a component of your own, extend `DotPart` and give it
`layout()` and `paintDots({ base, over, cols, rows })`, which draws at one
pixel per dot: on `base` for pictures, and on `over` in white for dots and
black for gaps.

### A site from JSON

```js
import { dotSite } from 'dot-screen/site';

dotSite(document.body, {
  theme: { preset: 'paper', pitch: 3, pitchNarrow: 2 },
  nav: [{ text: 'Home', to: 'home' }, { text: 'Book', to: 'book' }],
  pages: {
    home: [
      { type: 'heading', text: 'Loch Ness Tours' },
      { type: 'image', src: 'loch.jpg', alt: 'The loch at sunset' },
      { type: 'text', text: 'Daily sailings from Fort Augustus.' },
      { type: 'button', text: 'Book', to: 'book' },
    ],
    book: [{ type: 'heading', text: 'Book a sailing' }],
  },
});
```

Each block becomes one component, so JSON and HTML can do the same things.

| Block | Settings |
|---|---|
| `heading` | `text`, `level`, `scale`, `align`, `speed`, `cursor` |
| `text` | `text`, `scale`, `align`, `speed`, `cursor`, `backdrop`, `margin` |
| `image` | `src`, `alt`, `ratio`, `fit` |
| `button` | `text`, and what it does (below), `scale`, `disabled` |
| `rule` | `dashed`, `weight` |
| `panel` | `blocks`, `dashed` |
| `row` | `blocks`: side by side, wrapping on narrow screens; `gap` |
| `spacer` | `size` in dots |
| `backdrop` | `src`, `pattern`, `strength`, `fit` |
| `quote` | `text`, `scale` |
| `list` | `items` (a list of texts), `ordered`, `scale` |
| `badge` | `text` |
| `input` | `name`, `label`, `value`, `placeholder`, `kind` (text, email, password, …), `required`, `disabled` |
| `check` | `name`, `text`, `checked`, `switch`, `disabled` |
| `progress` | `value`, `max` |
| `details` | `summary`, `blocks`, `open` |
| `chart` | `values`, `labels`, `kind` (bars or line), `alt`, `ratio` |
| `table` | `columns` (the headings), `rows` (a list of lists) |
| `tabs` | `tabs`: a list of `{ label, blocks }`; `selected` |
| `select` | `name`, `label`, `options`, `value`, `disabled` |
| `radio` | `name`, `label`, `options`, `value`, `disabled` |
| `slider` | `name`, `label`, `min`, `max`, `step`, `value`, `disabled` |
| `textarea` | `name`, `label`, `value`, `placeholder`, `rows`, `required`, `disabled` |
| `icon` | `name`, `scale`, `label` |
| `alert` | `text`, `kind` |
| `card` | `src`, `alt`, `ratio`, `heading`, `blocks` |
| `dialog` | `id`, `heading`, `blocks` |
| `footer` | `blocks` |
| `grid` | `blocks`, `min`, `gap` |
| `code` | `text` |
| `ticker` | `text`, `speed`, `scale` |
| `avatar` | `src`, `alt`, `name`, `size` |
| `skeleton` | `lines`, `ratio` |
| `stat` | `value`, `label` |
| `countdown` | `to` (as `2027-01-01T00:00:00Z`), `scale` |
| `breadcrumb` | `items`: a list of `{ text, to }` or `{ text, href }`; the last has only `text` |
| `pagination` | `name`, `pages`, `page`, `action` (sent when the page changes) |
| `carousel` | `blocks`, `auto`, `selected` |
| `menu` | `label`, `items` (a list of buttons) |
| `split` | `side`, `main` (each a list of blocks), `sideWidth`, `mainWidth`, `gap` |
| `file` | `name`, `label`, `accept`, `multiple`, `required` |
| `video` | `src`, `alt`, `ratio`, `autoplay`, `loop` |
| `visualiser` | `src`, `bars` |

`image`, `card`, `backdrop` and `video` also take `mode` and `colorMode` for
that picture alone, and `input` takes `required`, `pattern`, `min`, `max`,
`minlength`, `maxlength` and the kinds `date`, `time`, `month`, `week` and
`datetime-local`.

`options` is a list of texts, or of `{ "value", "text" }`. In the `text` of a
heading, text or quote, `[words](address)` is a link and `*words*` is emphasis:
`"See [the times](#/times), *daily*."`

Any block can have an `id`, `hidden: true` to start hidden, and a `tip`.

A button does one of a small fixed set of things:

| Setting | Does |
|---|---|
| `to: 'book'` | goes to that page |
| `href: 'https://…'` | opens a web address (`newTab: true` for a new tab) |
| `show`, `hide`, `toggle` | shows or hides the block with that `id`, or opens and closes a dialog |
| `toast: 'Saved'` | shows a short message at the foot of the window |
| `action: 'name'` | tells your script, and does nothing itself; the event carries the values of the page's fields |
| `validate: true` | checks the page's fields first; if one is not valid it shows the messages and does nothing else |

- **Pages** are kept in the address as `#/book`, so the back button works and
  no server set-up is needed.
- **`nav`** is the links of the header shown on every page, beside the `title`;
  on a phone they fold behind a menu button. **`footer`** is a list of blocks
  shown at the foot of every page.
- **Text is never read as HTML**, and addresses may only be `http`, `https`,
  `mailto` or `tel` (plus `data` and `blob` for pictures), so JSON from
  somewhere you do not control cannot run script.
- **Mistakes are reported** when the site is built, with their place:
  `dotSite: pages.home[2] (button): "text" is needed`.
- **Editors can check it**: `schema/dot-site.schema.json` is a JSON Schema for
  the format.

`dotSite` returns `{ element, page, pages, view, go(name), update(json),
toHTML(), destroy() }`. Every page is built at the start, each in its own
`<section>`, and `view` is the one showing.

### One HTML file

`site.toHTML()` returns the whole site as the text of one HTML file. Every
page's words are in the file as ordinary elements, so it can be read without
scripts and by search engines that do not run them. With scripts it draws
itself in dots and its pages, links and buttons work as before, with no JSON:

```js
const html = site.toHTML(); // loads dot-site.js from the jsDelivr CDN
const html = site.toHTML({ scripts: '/js/dot-screen/' }); // or from your own folder
```

The file ends with two lines of script: `import { hydrate } from '…/dot-site.js'`
and `hydrate(document.querySelector('dot-page'))`. `hydrate` brings to life any
`<dot-page>` laid out that way, and returns the same object as `dotSite`
without `update`. What a button does is kept in `data-` attributes, which is
why it survives. Block types of your own are written out as they stand, but
their script is yours to load again. The example site has a button in its
footer that saves it this way.

### Behaviour in script

JSON holds content; behaviour stays in ordinary script, in two ways.

A button with an `action` sends an event, with what the named fields on the
page hold at that moment:

```js
site.element.addEventListener('dot-action', (event) => {
  if (event.detail.name === 'send') {
    const { email, news } = event.detail.values; // text for an input, true or false for a check
    subscribe(email, news);
  }
});
```

And `defineBlock` adds a block type of your own, built by your code and then
placed from the JSON like any other:

```js
import { defineBlock } from 'dot-screen/site';

defineBlock('clock', () => {
  const clock = document.createElement('dot-text');
  setInterval(() => (clock.textContent = new Date().toLocaleTimeString()), 1000);
  return clock;
});
// in the JSON: { "type": "clock" }
```

`demo/site.html` and `demo/site.json` are a five-page example using both.
`demo/assets/` holds its picture, a short film and a tune.

### Limits of this first version

- One `<dot-page>` to a document. A picture can have its own colour, and
  dither or threshold shading, but opacity shading is for the whole page.
- Text can hold links and emphasis, but one size and one font: there is no
  bold or italic lettering.
- Pictures must be on the same site or served with CORS headers.
- A page built from JSON is empty until the script runs; `site.toHTML()`
  writes it out as HTML for search engines and readers without scripts.
- A video or sound file needs a server that can send parts of a file (most
  do) for the position bar to move through it.
- In a text area, tapping places the caret by the hidden real text, which
  wraps differently from the dots, so the caret can land a little off.
- Messages for a value that is not valid are the browser's own, in the
  browser's language.

## How it works

1. The source frame is drawn onto a hidden canvas with one pixel per dot.
2. Each pixel becomes a brightness (Rec. 709 luma), adjusted by the tone options.
3. The shading mode turns brightness into a size and an opacity for that dot.
4. A WebGL fragment shader draws every circle in one pass. Where WebGL is
   missing, a Canvas 2D renderer stamps pre-drawn dots instead. On an `<svg>`
   element, each dot is a `<circle>` whose radius and opacity are updated.

## Speed

Measured on a 2019 laptop with integrated graphics (Intel Iris Plus 645), in
Chrome at 1280 × 720, the script time per frame was:

| Dots | Script time per frame |
|---|---|
| 25,000 | 5 ms |
| 100,000 | 9 ms |
| 230,000 | 20 ms |

A whole page drawn by `<dot-page>` took about 6 ms of script per frame while
scrolling, on the same laptop at a phone's size (75,000 dots, in colour). A
source can return an `ImageData` the size of the grid from `frame()`, which is
used as it is with nothing copied: the quickest way to feed a screen.

The Canvas 2D fallback is far slower: about 5 ms per thousand dots on the same
laptop, so it suits grids of a few thousand dots.

Live SVG took about 3 ms of script per frame for 1,600 dots, 7 ms for 6,400 and
12 ms for 14,400 on the same laptop, before the browser's own work to redraw
the circles.

## Browser support

Any current browser. Animated GIFs need the `ImageDecoder` API, which Chrome,
Edge and recent Firefox have; in a browser without it a GIF shows its first
frame. Only Chrome has been tested so far.

## Tests

```sh
npm install
npm test
```

The tests run the demo and both renderers in headless Chrome, using the Chrome
already installed. Set `CHROME=/path/to/chrome` to use another one.

## Licence

MIT
