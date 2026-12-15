// Página de gracias: verifica el pago y devuelve los enlaces de lo comprado.
// La lógica vive en lib/purchase.js (compartida con el aviso de Stripe que manda el correo).
const { isConfigured, loadPurchase, recordOrders } = require('../lib/purchase');
const { isEmailConfigured } = require('../lib/email');

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Método no permitido' });
    }

    if (!isConfigured()) {
        console.error('[get-purchase-links] Faltan variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY y/o STRIPE_SECRET_KEY');
        return res.status(500).json({ error: 'Configuración incompleta' });
    }

    var sessionId = req.body && req.body.sessionId;
    var result = await loadPurchase(sessionId, 'get-purchase-links');
    if (!result.ok) {
        return res.status(result.status).json(result.body);
    }

    // Registrar el pedido (independiente: si falla, el comprador recibe igualmente su enlace)
    await recordOrders(result.session, result.purchased, 'get-purchase-links');

    // Solo lo necesario para la página de gracias
    return res.status(200).json({
        success: true,
        purchases: result.purchases,
        // Con el correo configurado, la página avisa de que el enlace llega también por email
        emailEnabled: isEmailConfigured() && !!process.env.STRIPE_WEBHOOK_SECRET
    });
};
