import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TG_API = 'https://api.telegram.org/bot' + BOT_TOKEN;
const GEO_API = 'https://nominatim.openstreetmap.org/reverse?format=json&accept-language=uz';

async function sendMessage(chatId, text, keyboard = null) {
  const body = {
    chat_id: chatId,
    text: text,
    reply_markup: keyboard
      ? { keyboard, resize_keyboard: true, one_time_keyboard: false }
      : { remove_keyboard: true },
  };
  await fetch(TG_API + '/sendMessage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function getAddressFromCoords(lat, lon) {
  try {
    const res = await fetch(GEO_API + '&lat=' + lat + '&lon=' + lon, {
      headers: { 'User-Agent': 'YolYolakayTaxiBot/1.0' }
    });
    const data = await res.json();
    return data.display_name ? data.display_name.split(',').slice(0, 3).join(',') : `${lat}, ${lon}`;
  } catch {
    return `${lat}, ${lon}`;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(200).send('Bot ishlamoqda!');

  const update = req.body;
  const msg = update?.message;
  if (!msg) return res.status(200).send('OK');

  const chatId = String(msg.chat.id);
  const text = msg.text?.trim();
  const clientName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || 'Mijoz';

  const mainKeyboard = [[{ text: '🚖 Taksi chaqirish' }]];
  const cancelKeyboard = [[{ text: '❌ Bekor qilish' }]];

  if (text === '/start' || text === '❌ Bekor qilish') {
    await supabase.from('rides').delete().eq('telegram_chat_id', chatId).like('status', 'step_%');
    await sendMessage(
      chatId,
      "Assalomu alaykum! Yo'l-yo'lakay taksi xizmatiga xush kelibsiz.\nQayerga boramiz?",
      mainKeyboard
    );
    return res.status(200).send('OK');
  }

  if (text === '🚖 Taksi chaqirish') {
    await supabase.from('rides').delete().eq('telegram_chat_id', chatId).like('status', 'step_%');
    await supabase.from('rides').insert({
      telegram_chat_id: chatId,
      client_name: clientName,
      status: 'step_phone',
    });

    await sendMessage(chatId, '📞 Telefon raqamingizni yuboring:', [
      [{ text: '📞 Telefon raqamni yuborish', request_contact: true }],
      [{ text: '❌ Bekor qilish' }],
    ]);
    return res.status(200).send('OK');
  }

  const { data: draft } = await supabase
    .from('rides')
    .select('*')
    .eq('telegram_chat_id', chatId)
    .like('status', 'step_%')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!draft) {
    await sendMessage(chatId, "Buyurtma berish uchun tugmani bosing:", mainKeyboard);
    return res.status(200).send('OK');
  }

  if (draft.status === 'step_phone') {
    const phone = msg.contact?.phone_number || text;
    if (!phone) {
      await sendMessage(chatId, 'Iltimos, telefon raqamingizni yuboring.');
      return res.status(200).send('OK');
    }

    await supabase.from('rides').update({ client_phone: phone, status: 'step_pickup' }).eq('id', draft.id);

    await sendMessage(chatId, '📍 Qayerdan ketasiz? Manzilni yozing yoki lokatsiya yuboring:', [
      [{ text: '📍 Lokatsiya yuborish', request_location: true }],
      [{ text: '✍️ Manzilni yozish' }],
      [{ text: '❌ Bekor qilish' }],
    ]);
    return res.status(200).send('OK');
  }

  if (draft.status === 'step_pickup') {
    if (text === '✍️ Manzilni yozish') {
      await sendMessage(chatId, "Turgan manzilingizni (ko'cha yoki mo'ljalni) yozib yuboring:", cancelKeyboard);
      return res.status(200).send('OK');
    }

    let pickup = text;
    if (msg.location) {
      pickup = await getAddressFromCoords(msg.location.latitude, msg.location.longitude);
    }

    if (!pickup) {
      await sendMessage(chatId, 'Manzilni yozing yoki lokatsiya tugmasini bosing.');
      return res.status(200).send('OK');
    }

    await supabase.from('rides').update({ pickup_location: pickup, status: 'step_dropoff' }).eq('id', draft.id);
    await sendMessage(chatId, '🏁 Qayerga borasiz? (Manzilni yozib yuboring):', cancelKeyboard);
    return res.status(200).send('OK');
  }

  if (draft.status === 'step_dropoff' && text) {
    await supabase
      .from('rides')
      .update({ dropoff_location: text, status: 'pending' })
      .eq('id', draft.id);

    await sendMessage(
      chatId,
      `✅ Buyurtmangiz qabul qilindi!\n\n📍 Qayerdan: ${draft.pickup_location}\n🏁 Qayerga: ${text}\n\nYaqin atrofdagi haydovchilarga yuborildi, tez orada bog'lanishadi.`,
      mainKeyboard
    );
    return res.status(200).send('OK');
  }

  return res.status(200).send('OK');
}
