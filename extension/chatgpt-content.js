(() => {
  if (window.__ANIMACUAN_CHATGPT_BRIDGE__) return;
  window.__ANIMACUAN_CHATGPT_BRIDGE__ = true;

  const CONTENT_TARGET = 'ANIMACUAN_CHATGPT_CONTENT';
  const DEFAULT_RESPONSE_TIMEOUT = 180000;
  const POLL_INTERVAL = 250;
  const STABLE_RESPONSE_TIME = 1800;

  let requestInProgress = false;

  function isVisible(element) {
    if (!element) return false;
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }

  function findPromptInput() {
    const selectors = ['#prompt-textarea','form [role="textbox"][contenteditable="true"]','form [contenteditable="true"]','[role="textbox"][contenteditable="true"]','div[contenteditable="true"]','textarea'];
    for (const selector of selectors) {
      const elements = [...document.querySelectorAll(selector)].filter(isVisible).filter(element => !element.hasAttribute('disabled'));
      if (elements.length) return elements[elements.length - 1];
    }
    return null;
  }

  function getMessageText(element) {
    if (!element) return '';
    const response = element.querySelector('[data-dil-response]');
    if (response) return (response.innerText || response.textContent || '').trim();
    const markdown = element.querySelector('[data-markdown-text-style="assistant-message"]');
    if (markdown) return (markdown.innerText || markdown.textContent || '').trim();
    return (element.innerText || element.textContent || '').trim();
  }

  function findAssistantMessages() {
    const main = document.querySelector('main');
    if (!main) return [];
    const found = new Set();
    for (const selector of ['[data-markdown-text-style="assistant-message"]','[data-dil-response]']) {
      main.querySelectorAll(selector).forEach(element => found.add(element.closest('div.group.flex.min-w-0.flex-col') || element));
    }
    main.querySelectorAll('[data-message-author-role="assistant"]').forEach(element => found.add(element));
    return [...found].filter(isVisible).map(element => ({
      element,
      text: getMessageText(element),
      id: element.querySelector('[data-dil-message-id]')?.getAttribute('data-dil-message-id') ||
        element.querySelector('[data-message-id]')?.getAttribute('data-message-id') || element.getAttribute('data-message-id') || ''
    })).filter(item => item.text.length > 0);
  }

  function getAssistantSnapshot() {
    return findAssistantMessages().map(item => ({ id: item.id, text: item.text }));
  }

  function findStopButton() {
    return [...document.querySelectorAll('button')].filter(isVisible).find(button => {
      const label = [button.getAttribute('aria-label'),button.getAttribute('data-testid'),button.getAttribute('title'),button.innerText].filter(Boolean).join(' ').toLowerCase();
      return label.includes('stop generating') || label.includes('stop response') || label.includes('stop streaming') || label.includes('hentikan');
    }) || null;
  }

  function findSendButton(input) {
    const scope = input?.closest('form') || document;
    const buttons = [...scope.querySelectorAll('button')].filter(isVisible).filter(button => !button.disabled);
    const preferred = buttons.find(button => {
      const label = [button.getAttribute('aria-label'),button.getAttribute('data-testid'),button.getAttribute('title')].filter(Boolean).join(' ').toLowerCase();
      return label.includes('send') || label.includes('kirim') || label.includes('submit');
    });
    if (preferred) return preferred;
    return buttons.find(button => (button.getAttribute('data-testid') || '').includes('send-button')) || null;
  }

  function setInputValue(input, value) {
    input.focus();
    if (input.tagName === 'TEXTAREA' || input.tagName === 'INPUT') {
      const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
      if (setter) setter.call(input, value); else input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(input);
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand('insertText', false, value);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
  }

  const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  async function waitForAnswer(beforeSnapshot, timeout) {
    const startedAt = Date.now();
    const beforeLast = beforeSnapshot[beforeSnapshot.length - 1] || null;
    let lastText = '';
    let stableSince = 0;
    let latestText = '';
    let sawGeneration = false;

    while (Date.now() - startedAt < timeout) {
      const current = getAssistantSnapshot();
      const currentLast = current[current.length - 1] || null;
      const isNewMessage = current.length > beforeSnapshot.length;
      const isChangedMessage = currentLast && beforeLast && (currentLast.id !== beforeLast.id || currentLast.text !== beforeLast.text);
      const stopButton = findStopButton();
      if (stopButton) sawGeneration = true;

      if (currentLast && (isNewMessage || isChangedMessage)) {
        latestText = currentLast.text;
        if (latestText !== lastText) {
          lastText = latestText;
          stableSince = Date.now();
        } else if (!stableSince) stableSince = Date.now();
        if (latestText && !stopButton && stableSince && Date.now() - stableSince >= STABLE_RESPONSE_TIME) {
          return { ok: true, text: latestText };
        }
      } else if (sawGeneration && !stopButton && latestText && stableSince && Date.now() - stableSince >= STABLE_RESPONSE_TIME) {
        return { ok: true, text: latestText };
      }
      await wait(POLL_INTERVAL);
    }

    return {
      ok: false,
      message: latestText ? 'Respons ChatGPT ditemukan, tetapi belum selesai diproses sebelum batas waktu.' : 'Waktu tunggu habis. ANIMACUAN belum menemukan jawaban ChatGPT yang baru.'
    };
  }

  async function sendPrompt(prompt, requestedTimeout) {
    if (requestInProgress) return { ok: false, message: 'Permintaan ChatGPT sebelumnya masih berjalan.' };
    if (typeof prompt !== 'string' || !prompt.trim()) return { ok: false, message: 'Prompt ChatGPT kosong.' };
    requestInProgress = true;
    try {
      const input = findPromptInput();
      if (!input) return { ok: false, message: 'Kolom pesan ChatGPT tidak ditemukan.' };
      const beforeSnapshot = getAssistantSnapshot();
      const timeout = Math.max(Number(requestedTimeout) || DEFAULT_RESPONSE_TIMEOUT, 30000);
      setInputValue(input, prompt.trim());
      await wait(350);
      const sendButton = findSendButton(input);
      if (sendButton) sendButton.click();
      else {
        input.focus();
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter',code: 'Enter',keyCode: 13,which: 13,bubbles: true }));
      }
      const result = await waitForAnswer(beforeSnapshot, timeout);
      return result.ok ? { ok: true, text: result.text, response: result.text } : result;
    } catch (error) {
      return { ok: false, message: error?.message || 'Terjadi kesalahan saat membaca jawaban ChatGPT.' };
    } finally {
      requestInProgress = false;
    }
  }

  function getStatus() {
    const input = findPromptInput();
    return { ok: true,connected: true,ready: Boolean(input),loggedIn: Boolean(input),inputAvailable: Boolean(input),assistantMessageCount: getAssistantSnapshot().length,url: location.href };
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || message.target !== CONTENT_TARGET) return false;
    if (message.action === 'PING') {
      sendResponse(getStatus());
      return false;
    }
    if (message.action === 'SEND_PROMPT') {
      sendPrompt(message.prompt, message.timeout).then(sendResponse).catch(error => sendResponse({ ok: false,message: error?.message || 'Kesalahan tidak diketahui.' }));
      return true;
    }
    sendResponse({ ok: false,message: 'Perintah tidak dikenal oleh ChatGPT Content Script.' });
    return false;
  });

  console.info('[ANIMACUAN] ChatGPT bridge aktif.');
})();
