# ANIMACUAN implementation status

## Version 0.2.0 — AI ide and script foundation
- Chrome Extension Manifest V3 + Side Panel retained.
- Local Node.js bridge exposes `/health` and `/generate`.
- Google Gemini Developer API text generation is called server-side using `x-goog-api-key`.
- API key is supplied from the open extension panel and is not persisted by ANIMACUAN.
- Working UI actions: develop idea, draft script, copy script, choose video format and target duration.
- Style family and selected style are passed as context to the writing prompt.
- Voice generation, storyboard, animation, and MP4 rendering remain unimplemented.

## Security and limitations
- Bridge binds only to 127.0.0.1 and accepts generation requests only from a Chrome extension origin.
- Do not publish or share the API key. Restrict the key in Google AI Studio where possible.
- Gemini API usage may be subject to quotas, pricing, and account terms.
- The selected model is `gemini-3.8-flash`; availability and quota depend on Google's service and account.
