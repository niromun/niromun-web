// Lógica de entrega compartida por /api/get-purchase-links (página de gracias)
// y /api/stripe-webhook (correo con el enlace). Vive fuera de /api para que
// Vercel no la publique como una función más.
const Stripe = require('stripe');
const { createClient } = require('@supabase/supabase-js');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'missing-stripe-key');

// Cliente con service role: puede leer product_files y escribir orders (ambas con RLS sin policies).
// Solo se usa en servidor; nunca se envía al navegador.
const supabase = createClient(
    process.env.SUPABASE_URL || 'https://missing-supabase-url.invalid',
    process.env.SUPABASE_SERVICE_ROLE_KEY || 'missing-service-role-key'
);

const SESSION_ID_RE = /^cs_(test|live)_[A-Za-z0-9]+$/;

function isConfigured() {
    return !!(process.env.SUPABASE_SERVICE_ROLE_KEY && process.env.STRIPE_SECRET_KEY && process.env.SUPABASE_URL);
}

function fail(status, body) {
    return { ok: false, status: status, body: body };
}

// Verifica el pago en Stripe y devuelve lo comprado con sus enlaces.
// Si algo falla, devuelve { ok: false, status, body } con la respuesta HTTP que tocaría.
async function loadPurchase(sessionId, logTag) {
    var tag = '[' + (logTag || 'purchase') + ']';

    if (typeof sessionId !== 'string' || !SESSION_ID_RE.test(sessionId)) {
        return fail(400, { error: 'Sesión no válida' });
    }

    // === 1. Verificar el pago en Stripe ===
    var session, lineItems;
    try {
        session = await stripe.checkout.sessions.retrieve(sessionId);
    } catch (err) {
        if (err && err.code === 'resource_missing') {
            return fail(404, { error: 'Sesión no encontrada' });
        }
        console.error(tag, 'Error recuperando sesión de Stripe:', err.message);
        return fail(502, { error: 'No se pudo verificar el pago' });
    }

    // 'no_payment_required' cubre compras con un código promocional del 100%
    var isPaid = session.status === 'complete' &&
        (session.payment_status === 'paid' || session.payment_status === 'no_payment_required');
    if (!isPaid) {
        if (session.status === 'complete') {
            // Método de pago diferido: Stripe lo confirmará más tarde
            console.error(tag, 'Pago completado pero pendiente de confirmar:', sessionId);
            return fail(202, { pending: true, error: 'Pago en proceso' });
        }
        return fail(402, { error: 'Pago no completado' });
    }

    try {
        var li = await stripe.checkout.sessions.listLineItems(sessionId, {
            limit: 100,
            expand: ['data.price.product']
        });
        lineItems = li.data;
    } catch (err) {
        console.error(tag, 'Error leyendo line items de Stripe:', err.message);
        return fail(502, { error: 'No se pudo verificar el pago' });
    }

    // Slug, cantidad e importe pagado de cada producto (la línea de envío no tiene slug)
    var purchased = [];
    lineItems.forEach(function (item) {
        var product = item.price && item.price.product;
        var slug = product && product.metadata && product.metadata.slug;
        if (!slug) return;
        purchased.push({ slug: slug, quantity: item.quantity || 1, amount_cents: item.amount_total });
    });

    if (purchased.length === 0) {
        console.error(tag, 'Sesión pagada sin productos identificables:', sessionId);
        return fail(422, { error: 'No se encontraron productos en la compra' });
    }

    // === 2. Leer productos y enlaces (sin filtrar por active: lo comprado se entrega siempre) ===
    var slugs = purchased.map(function (p) { return p.slug; });
    var { data: products, error: productsError } = await supabase
        .from('products')
        .select('id, slug, name, type')
        .in('slug', slugs);

    if (productsError) {
        console.error(tag, 'Error leyendo products:', productsError.message);
        return fail(500, { error: 'Error al recuperar la compra' });
    }

    var digitalIds = products.filter(function (p) { return p.type === 'digital'; })
        .map(function (p) { return p.id; });

    var filesMap = {};
    if (digitalIds.length > 0) {
        var { data: files, error: filesError } = await supabase
            .from('product_files')
            .select('product_id, file_url')
            .in('product_id', digitalIds);

        if (filesError) {
            console.error(tag, 'Error leyendo product_files:', filesError.message);
            return fail(500, { error: 'Error al recuperar los enlaces' });
        }
        files.forEach(function (f) { filesMap[f.product_id] = f.file_url; });
    }

    var purchases = products.map(function (p) {
        var url = p.type === 'digital' ? (filesMap[p.id] || null) : null;
        if (p.type === 'digital' && !url) {
            console.error(tag, 'ENTREGA FALLIDA: producto digital sin enlace en product_files', {
                slug: p.slug, sessionId: sessionId
            });
        }
        return { slug: p.slug, name: p.name, type: p.type, url: url };
    });

    return { ok: true, session: session, purchased: purchased, purchases: purchases };
}

function customerEmail(session) {
    return (session.customer_details && session.customer_details.email) || session.customer_email || '';
}

// Registra una fila por producto en orders. Nunca lanza: devuelve true si se guardó.
// Idempotente: recargar la página o recibir el aviso de Stripe dos veces no duplica
// (UNIQUE stripe_session_id + product_slug).
async function recordOrders(session, purchased, logTag) {
    var tag = '[' + (logTag || 'purchase') + ']';
    try {
        var email = customerEmail(session);
        var rows = purchased.map(function (p) {
            return {
                stripe_session_id: session.id,
                customer_email: email,
                product_slug: p.slug,
                quantity: p.quantity,
                amount_cents: p.amount_cents,
                status: session.livemode ? 'completed' : 'test'
            };
        });
        var { error: orderError } = await supabase
            .from('orders')
            .upsert(rows, { onConflict: 'stripe_session_id,product_slug', ignoreDuplicates: true });
        if (orderError) {
            console.error(tag, 'Error registrando pedido:', orderError.code, orderError.message, orderError.details, { sessionId: session.id });
            return false;
        }
        return true;
    } catch (err) {
        console.error(tag, 'Error inesperado registrando pedido:', err.message, { sessionId: session.id });
        return false;
    }
}

module.exports = {
    stripe: stripe,
    supabase: supabase,
    isConfigured: isConfigured,
    loadPurchase: loadPurchase,
    recordOrders: recordOrders,
    customerEmail: customerEmail
};
