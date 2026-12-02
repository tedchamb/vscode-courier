// highlight.js ships typings for its main entry point and its language
// modules, but not for the smaller `lib/common` bundle.
declare module 'highlight.js/lib/common' {
	import type { HLJSApi } from 'highlight.js';
	const hljs: HLJSApi;
	export default hljs;
}
