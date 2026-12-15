// Aviso de Stripe (webhook) al completarse un pago: envía al comprador un correo
// con los enlaces de sus plantillas, aunque cierre la ventana antes de volver a la web.
//
// Usa la firma Web estándar (Request -> Response) porque Stripe firma el cuerpo exacto
// y la firma clásica (req, res) de Vercel lo entrega ya interpretado.
import purchaseLib from '../lib/purchase.js';
import emailLib from '../lib/email.js';

const { stripe, supabase, isConfigured, loadPurchase, recordOrders, customerEmail } = purchaseLib;
const { isEmailConfigured, sendPurchaseEmail } = emailLib;

const TAG = 'stripe-webhook';
const HANDLED_EVENTS = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'];

function json(status, body) {
    return new Response(JSON.stringify(body), {
        status: status,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
}

// Marca el correo como enviado antes de mandarlo, para no repetirlo si Stripe reenvía el aviso.
// Devuelve 'claimed' (enviar), 'already' (ya se envió) o 'unknown' (no se pudo comprobar: enviar igualmente).
async function claimEmail(sessionId) {
    var { data, error } = await supabase
        .from('orders')
        .update({ email_sent_at: new Date().toISOString() })
        .eq('stripe_session_id', sessionId)
        .is('email_sent_at', null)
        .select('id');
    if (error) {
        console.error('[' + TAG + '] No se pudo marcar el correo (¿falta la columna email_sent_at?):', error.message, { sessionId: sessionId });
        return 'unknown';
    }
    if (data && data.length > 0) return 'claimed';

    var { data: sent, error: sentError } = await supabase
        .from('orders')
        .select('id')
        .eq('stripe_session_id', sessionId)
        .not('email_sent_at', 'is', null)
        .limit(1);
    if (sentError) {
        console.error('[' + TAG + '] No se pudo comprobar si el correo ya se envió:', sentError.message, { sessionId: sessionId });
        return 'unknown';
    }
    return sent && sent.length > 0 ? 'already' : 'unknown';
}

async function releaseEmail(sessionId) {
    var { error } = await supabase
        .from('orders')
        .update({ email_sent_at: null })
        .eq('stripe_session_id', sessionId);
    if (error) {
        console.error('[' + TAG + '] No se pudo desmarcar el correo tras el fallo:', error.message, { sessionId: sessionId });
    }
}

export async function POST(request) {
    var secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret || !isConfigured()) {
        console.error('[' + TAG + '] Faltan variables de entorno: STRIPE_WEBHOOK_SECRET, STRIPE_SECRET_KEY, SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY');
        return json(500, { error: 'Configuración incompleta' });
    }

    // === 1. Comprobar que el aviso viene de Stripe ===
    var rawBody = await request.text();
    var signature = request.headers.get('stripe-signature');
    var event;
    try {
        event = stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch (err) {
        console.error('[' + TAG + '] Firma no válida:', err.message);
        return json(400, { error: 'Firma no válida' });
    }

    if (HANDLED_EVENTS.indexOf(event.type) === -1) {
        return json(200, { received: true, ignored: event.type });
    }

    var sessionId = event.data && event.data.object && event.data.object.id;

    // === 2. Verificar el pago y leer los enlaces (misma lógica que la página de gracias) ===
    var result = await loadPurchase(sessionId, TAG);
    if (!result.ok) {
        // Pago aún sin confirmar o sin cobrar: no hay nada que enviar (llegará otro aviso si se confirma).
        if (result.status === 202 || result.status === 402) {
            return json(200, { received: true, skipped: result.body.error });
        }
        // Sesión inexistente o sin productos de la tienda (p. ej. un pago de otra web en la misma cuenta).
        if (result.status === 404 || result.status === 422 || result.status === 400) {
            return json(200, { received: true, skipped: result.body.error });
        }
        // Fallo de Stripe o Supabase: que Stripe lo reintente más tarde.
        return json(500, { error: result.body.error });
    }

    var session = result.session;
    var ordersSaved = await recordOrders(session, result.purchased, TAG);

    var digital = result.purchases.filter(function (p) { return p.type === 'digital'; });
    if (digital.length === 0) {
        return json(200, { received: true, skipped: 'Sin productos digitales' });
    }

    var to = customerEmail(session);
    if (!to) {
        console.error('[' + TAG + '] Compra sin email del comprador:', sessionId);
        return json(200, { received: true, skipped: 'Sin email' });
    }

    if (!isEmailConfigured()) {
        console.error('[' + TAG + '] Correo NO enviado: faltan GMAIL_USER y/o GMAIL_APP_PASSWORD', { sessionId: sessionId });
        return json(500, { error: 'Correo sin configurar' });
    }

    // === 3. Enviar el correo una sola vez ===
    var claim = ordersSaved ? await claimEmail(sessionId) : 'unknown';
    if (claim === 'already') {
        return json(200, { received: true, skipped: 'Correo ya enviado' });
    }

    try {
        await sendPurchaseEmail(to, digital);
    } catch (err) {
        console.error('[' + TAG + '] Error enviando el correo:', err.message, { sessionId: sessionId });
        if (claim === 'claimed') await releaseEmail(sessionId);
        // 500: Stripe reintenta el aviso durante varios días
        return json(500, { error: 'No se pudo enviar el correo' });
    }

    return json(200, { received: true, emailed: true });
}
