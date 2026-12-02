// Web Awesome elements the account and team pages use (sign-in, confirm, landing's teams, team
// page, join page, team room). The routes load this alongside their component so these stay out
// of the initial bundle; it's kept separate from the components so unit tests (jsdom) don't load
// the real elements.
import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/copy-button/copy-button.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
