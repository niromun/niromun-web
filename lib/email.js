// Correo al comprador con los enlaces de sus plantillas.
// Se envía desde la cuenta de Gmail de GMAIL_USER con una contraseña de aplicación
// (Cuenta de Google > Seguridad > Contraseñas de aplicaciones), nunca la contraseña normal.
const nodemailer = require('nodemailer');

const FROM_NAME = 'Níobe · niromun';

function isEmailConfigured() {
    return !!(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

function escapeHtml(s) {
    return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isSafeUrl(url) {
    return typeof url === 'string' && /^https:\/\//.test(url);
}

// digital: [{ name, url }] (url puede ser null si falta el enlace en product_files)
function buildPurchaseEmail(digital) {
    var single = digital.length === 1;
    var subject = single
        ? '¡Gracias por tu compra! Aquí tienes tu plantilla ♡'
        : '¡Gracias por tu compra! Aquí tienes tus plantillas ♡';

    var textItems = digital.map(function (p) {
        return '• ' + p.name + '\n  ' + (isSafeUrl(p.url)
            ? p.url
            : 'Tu enlace no está disponible ahora mismo. Responde a este correo y te lo envío ♡');
    }).join('\n\n');

    var text = [
        '¡Hola! ♡',
        '',
        '¡Muchísimas gracias por tu compra! Aquí ' + (single ? 'tienes el enlace a tu plantilla' : 'tienes los enlaces a tus plantillas') + ':',
        '',
        textItems,
        '',
        'Abre el enlace y elige «Usar plantilla» para guardarla en tu Canva.',
        'Guarda este correo por si necesitas volver a abrirla.',
        '',
        'Si tienes cualquier problema, responde a este correo y lo solucionamos.',
        '',
        'Espero que te quede una auténtica obra de arte (o algo parecido) JAJAJA ♡',
        'Níobe'
    ].join('\n');

    var htmlItems = digital.map(function (p) {
        var action = isSafeUrl(p.url)
            ? '<a href="' + escapeHtml(p.url) + '" target="_blank" rel="noopener" ' +
              'style="display:inline-block;margin-top:10px;padding:12px 22px;background:#5A3AA0;color:#ffffff;' +
              'border:2px solid #2A1A58;text-decoration:none;border-radius:8px;font-weight:bold;">Abrir plantilla en Canva ✦</a>'
            : '<span style="display:inline-block;margin-top:8px;color:#6b5b7b;">Tu enlace no está disponible ahora mismo. ' +
              'Responde a este correo y te lo envío ♡</span>';
        return '<div style="margin:0 0 18px;padding:16px 18px;background:#ffffff;border:2px solid #E6DDF5;border-radius:12px;">' +
            '<strong style="font-size:16px;color:#4a3b5c;">' + escapeHtml(p.name) + '</strong><br>' + action +
            '</div>';
    }).join('');

    var html =
        '<div style="background:#FAF6FF;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#4a3b5c;">' +
        '<div style="max-width:520px;margin:0 auto;">' +
        '<p style="font-size:18px;margin:0 0 12px;">¡Hola! ♡</p>' +
        '<p style="font-size:15px;line-height:1.5;margin:0 0 18px;">¡Muchísimas gracias por tu compra! Aquí ' +
        (single ? 'tienes el enlace a tu plantilla' : 'tienes los enlaces a tus plantillas') + ':</p>' +
        htmlItems +
        '<p style="font-size:14px;line-height:1.5;margin:0 0 8px;">Abre el enlace y elige <strong>Usar plantilla</strong> ' +
        'para guardarla en tu Canva.</p>' +
        '<p style="font-size:14px;line-height:1.5;margin:0 0 8px;">Guarda este correo por si necesitas volver a abrirla.</p>' +
        '<p style="font-size:14px;line-height:1.5;margin:0 0 18px;">Si tienes cualquier problema, responde a este correo y lo solucionamos.</p>' +
        '<p style="font-size:14px;line-height:1.5;margin:0;">Espero que te quede una auténtica obra de arte (o algo parecido) JAJAJA ♡<br>Níobe</p>' +
        '</div></div>';

    return { subject: subject, text: text, html: html };
}

async function sendPurchaseEmail(to, digital) {
    var user = process.env.GMAIL_USER;
    var transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
            user: user,
            // Google la muestra con espacios ("abcd efgh ..."); se aceptan ambas formas
            pass: String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '')
        },
        // Que un Gmail lento no deje colgada la función hasta su tiempo máximo
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });

    var msg = buildPurchaseEmail(digital);
    await transporter.sendMail({
        from: { name: FROM_NAME, address: user },
        to: to,
        replyTo: user,
        subject: msg.subject,
        text: msg.text,
        html: msg.html
    });
}

module.exports = {
    isEmailConfigured: isEmailConfigured,
    buildPurchaseEmail: buildPurchaseEmail,
    sendPurchaseEmail: sendPurchaseEmail
};
