// Web Awesome elements only the room uses (the rest are registered in main.ts). The room route
// loads this alongside room.ts so they stay out of the initial bundle; it's kept separate from
// the component so unit tests (jsdom) don't load the real elements.
import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/avatar/avatar.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";
import "@awesome.me/webawesome/dist/components/tooltip/tooltip.js";
import "@awesome.me/webawesome/dist/components/copy-button/copy-button.js";
import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
