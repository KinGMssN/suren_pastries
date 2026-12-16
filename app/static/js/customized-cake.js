(() => {
  const form = document.getElementById('cake-request-form');
  if (!form) return;

  const flavorSelect = document.getElementById('cake-flavor');
  const dateInput = document.getElementById('cake-date');
  const referenceInput = document.getElementById('cake-reference');
  const preview = document.getElementById('reference-preview');
  const previewImage = document.getElementById('reference-preview-image');
  const removeReferenceButton = document.getElementById('remove-reference');
  const status = document.getElementById('cake-form-status');
  const cakeRow = document.getElementById('cake-flavor-row');
  const cartFeedback = document.getElementById('cake-cart-feedback');
  const maxReferenceBytes = 5 * 1024 * 1024;
  let previewUrl = null;

  if (typeof window.updateFC === 'function') window.updateFC();

  const today = new Date();
  dateInput.min = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');

  document.querySelectorAll('[data-scroll-cakes]').forEach((button) => {
    button.addEventListener('click', () => {
      if (!cakeRow) return;
      cakeRow.scrollBy({
        left: Number(button.dataset.scrollCakes) * Math.max(cakeRow.clientWidth * 0.8, 260),
        behavior: 'smooth',
      });
    });
  });

  const addCardCake = (card) => {
    const button = card.querySelector('[data-action="add-cart"]');
    if (!button || typeof window.addCart !== 'function') return;
    const id = Number(card.dataset.itemId);
    const name = card.dataset.itemName || '';
    const price = Number(card.dataset.itemPrice);
    const emoji = card.dataset.itemEmoji || '🎂';
    if (!Number.isInteger(id) || !name || !Number.isFinite(price)) return;

    const selectOption = Array.from(flavorSelect.options).find((option) => option.textContent === name);
    if (selectOption) flavorSelect.value = selectOption.value;
    window.addCart(button, id, name, price, emoji);
    if (cartFeedback) cartFeedback.textContent = `${name} added to your cart.`;
  };

  document.querySelectorAll('.cake-product-card').forEach((card) => {
    card.addEventListener('click', (event) => {
      if (event.target.closest('button, a, input, select')) return;
      addCardCake(card);
    });
  });

  document.addEventListener('click', (event) => {
    const addButton = event.target.closest('.cake-product-card [data-action="add-cart"]');
    if (addButton && cartFeedback) cartFeedback.textContent = `${addButton.dataset.name} added to your cart.`;
  });

  const clearPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.hidden = true;
    previewImage.removeAttribute('src');
    referenceInput.value = '';
  };

  referenceInput.addEventListener('change', () => {
    const [file] = referenceInput.files;
    status.textContent = '';
    if (!file) {
      clearPreview();
      return;
    }

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      clearPreview();
      status.textContent = 'Choose a JPEG, PNG, or WebP image.';
      return;
    }
    if (file.size > maxReferenceBytes) {
      clearPreview();
      status.textContent = 'Choose a reference image smaller than 5 MB.';
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    previewImage.src = previewUrl;
    preview.hidden = false;
  });

  removeReferenceButton.addEventListener('click', clearPreview);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    status.textContent = '';

    const data = new FormData(form);
    const dateParts = String(data.get('date')).split('-');
    const readableDate = dateParts.length === 3 ? `${dateParts[2]}/${dateParts[1]}/${dateParts[0]}` : data.get('date');
    const messageLines = [
      'Hi Suren Pastries! I would like to enquire about a cake.',
      '',
      `Flavor: ${data.get('flavor')}`,
      `Size: ${data.get('size')}`,
      `Egg preference: ${data.get('egg_preference')}`,
      `Occasion: ${data.get('occasion')}`,
      `Date needed: ${readableDate}`,
    ];

    const cakeMessage = String(data.get('message') || '').trim();
    if (cakeMessage) messageLines.push(`Message on cake: ${cakeMessage}`);
    if (referenceInput.files.length) messageLines.push('I have a reference photo to attach in this WhatsApp chat.');
    messageLines.push('', 'Please confirm availability and the final price. Thank you!');

    const whatsappNumber = String(form.dataset.whatsappNumber || '').replace(/\D/g, '');
    if (!whatsappNumber) {
      status.textContent = 'WhatsApp ordering is not configured right now. Please contact the bakery directly.';
      return;
    }

    window.location.assign(`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(messageLines.join('\n'))}`);
  });
})();
