'use strict';
/*
  PICTURE.JS
  Tab 2: turns photos, text and effects into colors for each pixel, and sends them to the banner.

  THE IDEA
    1. The map tells us where each pixel sits on the banner.
    2. An EFFECT calculates the color for a place directly (see effects.js).
       For a PHOTO or TEXT, we paint a small picture of the banner, called the SCENE, and look at the colors
       around the pixel's place.
    3. For things that move, we do this again and again, frame by frame, like a movie.
    4. The finished movie goes to the ESP32, which plays it over and over without our help.

  Areas (see areas.js) always show an effect. A photo or text fills everything else.
*/

const SCENE_WIDTH = 200;                  // the scene is 200 points wide. More would not look any better.
const FRAMES_PER_SECOND = 15;             // the ESP32 blends between frames, so this looks smooth

let pictureMode = 'effect';               // what fills the banner: 'effect', 'photo' or 'text'
let chosenPictureColor = 0;               // which of the two colors the round buttons change
let sendingPicture = false;


// ------------------------------------------------------------------------------------------
// The layout: where each pixel sits in the scene
// ------------------------------------------------------------------------------------------

let layout = null;                        // calculated when needed, and kept until the map changes

function layoutChanged() {
  layout = null;
}

// The smallest rectangle around an outline: its center, and half of its longest side
function measureOutline(outline) {
  const allX = outline.map(function (place) { return place.x; });
  const allY = outline.map(function (place) { return place.y; });
  const left = Math.min(...allX);
  const right = Math.max(...allX);
  const top = Math.min(...allY);
  const bottom = Math.max(...allY);
  return { centerX: (left + right) / 2, centerY: (top + bottom) / 2, halfSize: Math.max((right - left) / 2, (bottom - top) / 2, 0.01) };
}

function getLayout() {
  if (layout !== null) return layout;
  const sceneHeight = Math.max(8, Math.round(map.shape * SCENE_WIDTH));

  // The whole banner, and then each area
  const wholeBanner = { centerX: 0.5, centerY: map.shape / 2, halfSize: Math.max(1, map.shape) / 2 };
  const areaBoxes = areas.map(function (area) { return measureOutline(area.outline); });

  const pixels = [];
  for (let i = 0; i < map.pixelCount; i++) {
    const point = map.points[i];
    if (point === null) {                 // not on the map, so it stays dark
      pixels.push(null);
      continue;
    }
    const area = findArea(point.x, point.y);
    const box = (area === -1) ? wholeBanner : areaBoxes[area];
    const radius = Math.max(point.radius, 0.004);
    pixels.push({
      number: i,
      area: area,                         // -1 = not in any area
      x: point.x,                         // on the banner
      y: point.y,
      radius: radius,
      effectX: (point.x - box.centerX) / box.halfSize,              // what an effect gets as x and y
      effectY: (point.y - box.centerY) / box.halfSize,
      samples: chooseSamples(point.x * SCENE_WIDTH, point.y * SCENE_WIDTH, radius * SCENE_WIDTH, sceneHeight)
    });
  }

  layout = { height: sceneHeight, pixels: pixels };
  updateSweeps();
  sceneCanvas.width = SCENE_WIDTH;
  sceneCanvas.height = sceneHeight;
  return layout;
}

// Chooses 24 spots, spread evenly over the area where this pixel's fibers end.
// They follow a spiral with the "golden angle", the same way a sunflower arranges its seeds.
function chooseSamples(centerX, centerY, radius, sceneHeight) {
  const GOLDEN_ANGLE = 2.39996;
  const samples = [];
  for (let i = 0; i < 24; i++) {
    const distance = radius * Math.sqrt((i + 0.5) / 24);
    const angle = i * GOLDEN_ANGLE;
    const x = clamp(Math.floor(centerX + distance * Math.cos(angle)), 0, SCENE_WIDTH - 1);
    const y = clamp(Math.floor(centerY + distance * Math.sin(angle)), 0, sceneHeight - 1);
    samples.push((y * SCENE_WIDTH + x) * 4);                         // its place in the list of image data
  }
  return samples;
}


// ------------------------------------------------------------------------------------------
// Painting the scene, for photos and text
// "time" goes from 0 (the start of the loop) to 1 (the end)
// ------------------------------------------------------------------------------------------

const sceneCanvas = document.createElement('canvas');                // never shown directly
const scenePen = sceneCanvas.getContext('2d', { willReadFrequently: true });

function paintScene(time) {
  const height = getLayout().height;
  scenePen.fillStyle = '#000';
  scenePen.fillRect(0, 0, SCENE_WIDTH, height);
  if (pictureMode === 'photo') paintPhoto(time, height);
  if (pictureMode === 'text') paintText(time, height);
  return scenePen.getImageData(0, 0, SCENE_WIDTH, height).data;
}

function measureText() {
  const size = getLayout().height * byId('text-size').value / 100;
  scenePen.font = 'bold ' + size + 'px system-ui, Roboto, sans-serif';
  return scenePen.measureText(byId('banner-text').value).width;
}

// The text starts just outside on the right, and moves until it has disappeared on the left
function paintText(time, height) {
  const textWidth = measureText();
  const distance = SCENE_WIDTH + textWidth;
  scenePen.fillStyle = '#' + mainStyle.colors[0];
  scenePen.textBaseline = 'middle';
  scenePen.fillText(byId('banner-text').value, SCENE_WIDTH - time * distance, height * 0.53);
}


// ------------------------------------------------------------------------------------------
// Photos and GIFs
// ------------------------------------------------------------------------------------------

// frames: a list of { image, milliseconds }. A photo has 1 frame, a GIF has more.
let photo = null;
let photoX = 0;                           // how far you dragged it, as a part of the width
let photoY = 0;
let quarterTurns = 0;                     // 0 to 3

function photoDuration() {
  let total = 0;
  for (const photoFrame of photo.frames) total += photoFrame.milliseconds;
  return total;
}

// Which frame of the GIF is showing at this time?
function photoFrameAt(time) {
  let remaining = time * photoDuration();
  for (const photoFrame of photo.frames) {
    if (remaining < photoFrame.milliseconds) return photoFrame.image;
    remaining -= photoFrame.milliseconds;
  }
  return photo.frames[photo.frames.length - 1].image;
}

function paintPhoto(time, height) {
  if (photo === null) return;
  const image = photoFrameAt(time);

  // When it lies on its side, width and height trade places
  let width = image.width;
  let tall = image.height;
  if (quarterTurns % 2 === 1) {
    width = image.height;
    tall = image.width;
  }
  const scaleToFill = Math.max(SCENE_WIDTH / width, height / tall);
  const scale = scaleToFill * byId('zoom').value / 100;

  // Move the paper, turn it, and then paint the photo in the middle
  scenePen.save();
  scenePen.translate(SCENE_WIDTH / 2 + photoX * SCENE_WIDTH, height / 2 + photoY * SCENE_WIDTH);
  scenePen.rotate(quarterTurns * Math.PI / 2);
  scenePen.scale(scale, scale);
  scenePen.imageSmoothingQuality = 'high';
  scenePen.drawImage(image, -image.width / 2, -image.height / 2);
  scenePen.restore();                                                // put the paper back
}

// Photos have millions of points and we need very few, so make a small copy (at most 600 points wide or tall)
function makeSmallCopy(image, width, height) {
  const scale = Math.min(1, 600 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const pen = canvas.getContext('2d');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Returns the frames of an animated file, or null if it does not move
async function readAnimation(file) {
  if (!window.ImageDecoder) return null;                             // this device cannot take GIFs apart
  const supported = await ImageDecoder.isTypeSupported(file.type);
  if (!supported) return null;

  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type: file.type });
  await decoder.completed;
  const count = Math.min(300, decoder.tracks.selectedTrack.frameCount);
  const frames = [];
  for (let i = 0; i < count && count > 1; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    const milliseconds = (image.duration || 100000) / 1000;          // the file counts in millionths of a second
    frames.push({
      image: makeSmallCopy(image, image.displayWidth, image.displayHeight),
      milliseconds: Math.max(20, milliseconds)
    });
    image.close();
  }
  decoder.close();
  if (frames.length === 0) return null;
  return frames;
}

async function openPhoto(file) {
  try {
    let frames = await readAnimation(file);
    if (frames === null) {
      const image = await createImageBitmap(file);
      frames = [{ image: makeSmallCopy(image, image.width, image.height), milliseconds: 1000 }];
    }
    photo = { frames: frames };
    photoX = 0;
    photoY = 0;
    quarterTurns = 0;
    byId('zoom').value = 100;
    previewTime = 0;
  } catch (error) {
    showToast("That file couldn't be opened as a picture.");
  }
}


// ------------------------------------------------------------------------------------------
// The color of each pixel
// ------------------------------------------------------------------------------------------

// The average color of the scene around a pixel
function colorFromScene(pixel, sceneData) {
  let red = 0;
  let green = 0;
  let blue = 0;
  for (const sample of pixel.samples) {
    red += sceneData[sample];
    green += sceneData[sample + 1];
    blue += sceneData[sample + 2];
  }
  const count = pixel.samples.length;
  return [red / count, green / count, blue / count];
}

// An effect with speed 1 goes around once every 5 seconds. For a smooth loop it must go around a WHOLE number
// of times during the movie, so we round.
const SECONDS_PER_ROUND = 5;

function colorFromEffect(pixel, style, time, movieSeconds) {
  const rounds = Math.max(1, Math.round(style.speed * movieSeconds / SECONDS_PER_ROUND));
  const effectTime = fraction(time * rounds);
  const color1 = hexToRgb(style.colors[0]);
  const color2 = hexToRgb(style.colors[1]);
  return findEffect(style.effect).draw(pixel.effectX, pixel.effectY, effectTime, color1, color2, pixel.across);
}

// The lights of one part of the banner. -1 = everything outside of the areas.
function pixelsInPart(area) {
  return layout.pixels.filter(function (pixel) { return pixel !== null && pixel.area === area; });
}

// Works out for every light how far along the sweep it is. Each part of the banner has its own sweep.
function updateSweeps() {
  for (let area = -1; area < areas.length; area++) {
    const pixels = pixelsInPart(area);
    if (pixels.length === 0) continue;
    const style = (area === -1) ? mainStyle : areas[area].style;
    const sweep = planSweep(pixels, findDirection(style, pixels));
    for (const pixel of pixels) pixel.across = placeInSweep(pixel, sweep);
  }
}

// Fills in one frame: 3 bytes (red, green, blue) for every pixel, beginning at position "start"
function drawFrame(time, movieSeconds, output, start) {
  const sceneData = (pictureMode === 'effect') ? null : paintScene(time);
  for (const pixel of getLayout().pixels) {
    if (pixel === null) continue;
    let color;
    if (pixel.area >= 0) color = colorFromEffect(pixel, areas[pixel.area].style, time, movieSeconds);
    else if (pictureMode === 'effect') color = colorFromEffect(pixel, mainStyle, time, movieSeconds);
    else color = colorFromScene(pixel, sceneData);
    output[start + pixel.number * 3] = color[0];
    output[start + pixel.number * 3 + 1] = color[1];
    output[start + pixel.number * 3 + 2] = color[2];
  }
}

// Does anything on the banner move?
function somethingMoves() {
  const styles = areas.map(function (area) { return area.style; });
  if (pictureMode === 'effect') styles.push(mainStyle);
  return styles.some(function (style) { return findEffect(style.effect).moves; });
}

// How many frames does one loop need?
function planMovie() {
  // Leave some storage for the map and for the file system itself
  const room = controller.storageBytes - 65536;
  const mostFrames = clamp(Math.floor(room / (map.pixelCount * 3)), 1, 400);

  // How long should it take?
  let seconds = SECONDS_PER_ROUND;
  if (pictureMode === 'photo' && photo !== null && photo.frames.length > 1) {
    seconds = photoDuration() / 1000;     // a GIF decides for itself
  } else if (pictureMode === 'text') {
    const distance = SCENE_WIDTH + measureText();
    seconds = distance / 60;              // the text moves 60 scene points per second, which is easy to read
  } else if (!somethingMoves()) {
    return { frames: 1, framesPerSecond: 1, seconds: 1 };
  }

  // If the movie does not fit, it gets fewer frames per second, but still takes the right time
  const frames = Math.min(Math.max(2, Math.round(seconds * FRAMES_PER_SECOND)), mostFrames);
  const framesPerSecond = clamp(Math.round(frames / seconds), 1, 60);
  return { frames: frames, framesPerSecond: framesPerSecond, seconds: seconds };
}


// ------------------------------------------------------------------------------------------
// The preview
// ------------------------------------------------------------------------------------------

const PREVIEW_WIDTH = 640;
let previewTime = 0;                      // from 0 to 1
let previewIsRunning = false;
let lastPreviewTime = 0;

function startPreview() {
  if (previewIsRunning) return;
  previewIsRunning = true;
  lastPreviewTime = performance.now();
  requestAnimationFrame(updatePreview);   // "call this function when the screen is ready for a new image"
}

function updatePreview(now) {
  const canBeSeen = isVisible('control-screen') && isVisible('picture-tab') && map !== null && !cameraIsOpen() && !editorIsOpen();
  if (!canBeSeen) {
    previewIsRunning = false;
    return;
  }
  requestAnimationFrame(updatePreview);
  if (sendingPicture || now - lastPreviewTime < 40) return;          // 25 times per second is enough
  const seconds = (now - lastPreviewTime) / 1000;
  lastPreviewTime = now;

  const canvas = byId('preview');
  const movie = planMovie();
  previewTime = fraction(previewTime + seconds / movie.seconds);
  if (movie.frames === 1) previewTime = 0;
  drawPreview(canvas, movie);
}

function drawPreview(canvas, movie) {
  const colors = new Uint8Array(map.pixelCount * 3);
  drawFrame(previewTime, movie.seconds, colors, 0);

  const width = PREVIEW_WIDTH;
  const height = Math.round(map.shape * width);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const pen = canvas.getContext('2d');

  // At the back: your banner. For a photo or text, also show the scene, very dim.
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);
  drawBannerPhoto(pen, width, height, 0.3);
  if (pictureMode !== 'effect') {
    pen.globalAlpha = 0.25;
    pen.drawImage(sceneCanvas, 0, 0, width, height);
    pen.globalAlpha = 1;
  }

  // On top: the light of every pixel, with the size of the area that it lights up
  for (const pixel of getLayout().pixels) {
    if (pixel === null) continue;
    const i = pixel.number * 3;
    pen.fillStyle = `rgb(${colors[i]}, ${colors[i + 1]}, ${colors[i + 2]})`;
    pen.beginPath();
    pen.arc(pixel.x * width, pixel.y * width, Math.max(5, pixel.radius * width), 0, 2 * Math.PI);
    pen.fill();
  }
  drawAreas(pen, width);
}


// ------------------------------------------------------------------------------------------
// Sending the movie to the banner
// ------------------------------------------------------------------------------------------

// Returns a message if something is missing, or an empty text if we can go ahead
function whatIsMissing() {
  if (pictureMode === 'photo' && photo === null) return 'Choose a photo or GIF first.';
  if (pictureMode === 'text' && byId('banner-text').value.trim() === '') return 'Type some text first.';
  return '';
}

async function sendPicture() {
  const problem = whatIsMissing();
  if (problem !== '') {
    showToast(problem);
    return;
  }
  if (sendingPicture || updatingFirmware) return;
  byId('send-picture').disabled = true;
  while (sharingMap) await sleep(50);     // only one upload at a time
  sendingPicture = true;
  device.keepAwake(true);

  // Make the whole movie
  const movie = planMovie();
  const frameSize = map.pixelCount * 3;
  const bytes = new Uint8Array(movie.frames * frameSize);
  for (let i = 0; i < movie.frames; i++) {
    drawFrame(i / movie.frames, movie.seconds, bytes, i * frameSize);
    if (i % 10 === 9) await sleep(0);     // let the screen refresh now and then
  }

  // spd=50 plays it at the speed that you saw in the preview
  const id = randomNumber(30000);
  const announcement = 'spd=50;up=' + [id, movie.frames, map.pixelCount, movie.framesPerSecond].join(',');
  const ok = await uploadFile(announcement, id, bytes, function (progress) {
    setText('send-picture', 'Sending ' + Math.round(progress * 100) + '%');
  });
  if (ok) showToast('Showing on your lights.');
  else showToast("The picture didn't get through. Stay close and send it again.");

  sendingPicture = false;
  byId('send-picture').disabled = false;
  setText('send-picture', 'Send to lights');
  device.keepAwake(false);
}


// ------------------------------------------------------------------------------------------
// The tab
// ------------------------------------------------------------------------------------------

function updatePictureTab() {
  const hasMap = (map !== null);
  const mapFits = (hasMap && map.pixelCount === Number(settings.cnt));
  setVisible('no-map', !hasMap);
  setVisible('has-map', hasMap);
  byId('send-picture').disabled = !mapFits;
  byId('fix-positions').disabled = !mapFits;
  byId('rotate-banner').disabled = !mapFits;
  if (hasMap && !mapFits) {
    setText('map-warning', 'This map is for ' + map.pixelCount + ' pixels, but the strip is set to ' + settings.cnt + '. Map again.');
  } else {
    setText('map-warning', '');
  }
  if (!hasMap) return;

  // Show the tools for the chosen mode. An area can only have an effect.
  updateAreaButtons();
  const isArea = (selectedArea !== -1);
  const showsEffect = (isArea || pictureMode === 'effect');
  for (const button of byId('mode-buttons').children) setPressed(button, button.dataset.mode === pictureMode);
  setVisible('mode-buttons', !isArea);
  byId('stage').classList.toggle('draggable', photoCanBeMoved());
  setVisible('photo-tools', !isArea && pictureMode === 'photo');
  setVisible('text-tools', !isArea && pictureMode === 'text');
  setVisible('effect-tools', showsEffect);
  setVisible('effect-speed-box', showsEffect && findEffect(selectedStyle().effect).moves);
  byId('effect-speed').value = selectedStyle().speed;
  setText('effect-speed-value', selectedStyle().speed);
  setVisible('direction-box', showsEffect && findEffect(selectedStyle().effect).sweeps === true);
  updateDirectionButtons();
  updateEffectTiles();
  updatePictureColors(showsEffect);
  startPreview();
}

function updateEffectTiles() {
  const style = selectedStyle();
  const tiles = byId('effect-tiles').children;
  for (let i = 0; i < EFFECTS.length; i++) {
    setPressed(tiles[i], EFFECTS[i].name === style.effect);
    let picture = EFFECTS[i].picture;
    picture = picture.replaceAll('COLOR1', '#' + style.colors[0]);
    picture = picture.replaceAll('COLOR2', '#' + style.colors[1]);
    tiles[i].firstChild.style.background = picture;
  }
}

function updatePictureColors(showsEffect) {
  // How many colors can you choose? Text has one, a photo brings its own.
  let count = 0;
  if (showsEffect) count = findEffect(selectedStyle().effect).colors;
  else if (pictureMode === 'text') count = 1;

  setVisible('picture-colors', count > 0);
  setVisible('picture-color-choice', count === 2);
  if (count < 2) chosenPictureColor = 0;
  const buttons = byId('picture-color-choice').children;
  for (let i = 0; i < 2; i++) {
    setPressed(buttons[i], i === chosenPictureColor);
    buttons[i].firstChild.style.background = '#' + selectedStyle().colors[i];
  }
}


// ---------- Buttons ----------

function updateDirectionButtons() {
  getLayout();                            // makes sure that pixelsInPart works
  const pixels = pixelsInPart(selectedArea);
  const chosen = (pixels.length > 0) ? findDirection(selectedStyle(), pixels) : DIRECTIONS[0];
  const buttons = byId('direction-buttons').children;
  for (let i = 0; i < DIRECTIONS.length; i++) setPressed(buttons[i], DIRECTIONS[i] === chosen);
}

for (const direction of DIRECTIONS) {
  const button = document.createElement('button');
  button.textContent = direction.arrow;
  button.setAttribute('aria-label', 'Sweep ' + direction.name);
  button.onclick = function () {
    selectedStyle().direction = direction.name;
    styleChanged();
  };
  byId('direction-buttons').append(button);
}

// Call this after changing the style of the selected part
function styleChanged() {
  saveAreas();
  getLayout();
  updateSweeps();
  updatePictureTab();
}

for (const effect of EFFECTS) {
  const tile = makeTile(effect.name, function () {
    selectedStyle().effect = effect.name;
    styleChanged();
  });
  byId('effect-tiles').append(tile);
}

fillSwatches('picture-swatches', function (color) {
  selectedStyle().colors[chosenPictureColor] = color;
  styleChanged();
});

byId('effect-speed').oninput = function () {
  selectedStyle().speed = Number(byId('effect-speed').value);
  styleChanged();
};

for (const button of byId('picture-color-choice').children) {
  button.onclick = function () {
    chosenPictureColor = Number(button.dataset.number);
    updatePictureTab();
  };
}

for (const button of byId('mode-buttons').children) {
  button.onclick = function () {
    pictureMode = button.dataset.mode;
    previewTime = 0;
    updatePictureTab();
  };
}

byId('photo-file').onchange = function () {
  const file = byId('photo-file').files[0];
  if (file) openPhoto(file);
  byId('photo-file').value = '';          // so that you can choose the same file again
};

byId('rotate').onclick = function () { quarterTurns = (quarterTurns + 1) % 4; };
byId('send-picture').onclick = sendPicture;


// ---------- Touching the preview ----------
// Tap an area to choose it. Drag a photo to move it.

let dragStart = null;                     // where your finger was at first, or null when it is not on the preview

function photoCanBeMoved() {
  return pictureMode === 'photo' && selectedArea === -1;
}

// Where is the finger? Measured in picture widths, like in the map.
function touchPosition(event) {
  const box = byId('preview').getBoundingClientRect();
  return {
    x: (event.clientX - box.left) / box.width,
    y: (event.clientY - box.top) / box.width
  };
}

byId('preview').onpointerdown = function (event) {
  byId('preview').setPointerCapture(event.pointerId);                // keep following it, even outside the preview
  const position = touchPosition(event);
  dragStart = { x: position.x, y: position.y, photoX: photoX, photoY: photoY };
};

byId('preview').onpointermove = function (event) {
  if (dragStart === null || !photoCanBeMoved()) return;
  const position = touchPosition(event);
  photoX = dragStart.photoX + position.x - dragStart.x;
  photoY = dragStart.photoY + position.y - dragStart.y;
};

byId('preview').onpointerup = function (event) {
  if (dragStart === null) return;
  const position = touchPosition(event);
  const wasTap = (Math.hypot(position.x - dragStart.x, position.y - dragStart.y) < 0.03);
  dragStart = null;
  if (wasTap) selectArea(findArea(position.x, position.y));
};

// The browser cancels a touch when it turns out that you are scrolling
byId('preview').onpointercancel = function () { dragStart = null; };
