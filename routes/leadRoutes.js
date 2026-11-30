const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const Lead = require('../models/Lead');

const router = express.Router();

// Its own sender name, so lead emails don't say "Dewhitt Fit" (EMAIL_FROM is the Fit sender).
const LEAD_EMAIL_FROM = process.env.LEAD_EMAIL_FROM || 'DeWhitt Designs <no-reply@dewhittdesigns.com>';
const BUSINESS_PHONE = process.env.BUSINESS_PHONE || '971-888-3720';

const PATH_LABELS = {
    'no-site': 'No website: free homepage preview',
    'has-site': 'Has a website: free redesign preview',
    'question': 'Question'
};
const CONTACT_LABELS = { call: 'Call', text: 'Text', email: 'Email' };

// Public form, so it gets its own, much tighter limit on top of the global one:
// 5 submissions per hour per IP is plenty for a real person.
const leadLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many requests from this connection. Please try again later, or call or text us.' }
});

// Anything typed by a visitor must be escaped before it goes into an email.
const esc = (value) =>
    String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

async function sendEmail(payload) {
    const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ from: LEAD_EMAIL_FROM, ...payload })
    });
    if (!response.ok) {
        throw new Error(`Resend error (${response.status}): ${await response.text()}`);
    }
}

const describeSource = (lead) => {
    const parts = [lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean);
    if (parts.length) return parts.join(' / ');
    if (lead.referrer) return `link from ${lead.referrer}`;
    return 'direct visit';
};

// Email you a heads-up. Returns quietly if email isn't configured: the lead is
// already saved in the database, so it is never lost.
async function notifyOwner(lead) {
    const to = process.env.LEAD_NOTIFY_EMAIL;
    if (!to || !process.env.RESEND_API_KEY) {
        console.warn('Lead saved, but no notification sent (LEAD_NOTIFY_EMAIL or RESEND_API_KEY is not set).');
        return;
    }

    const reach = lead.preferredContact
        ? `${CONTACT_LABELS[lead.preferredContact]}${lead.preferredContact !== 'email' && lead.phone ? ` ${lead.phone}` : ''}`
        : null;
    const rows = [
        ['Wants', PATH_LABELS[lead.path] || lead.path],
        ['Name', lead.name],
        ['Reach them by', reach],
        ['Phone', lead.phone],
        ['Email', lead.email],
        ['Business', lead.business],
        ['Trade', lead.trade],
        ['Service area', lead.serviceArea],
        ['Customers find them via', lead.foundVia],
        ['Current website', lead.website],
        ['Problems', lead.problems],
        ['Message', lead.message],
        ['Found us via', describeSource(lead)]
    ]
        .filter(([, value]) => value)
        .map(([label, value]) => `<tr><td style="padding:4px 12px 4px 0;color:#555;vertical-align:top"><b>${esc(label)}</b></td><td style="padding:4px 0">${esc(value)}</td></tr>`)
        .join('');

    await sendEmail({
        to,
        // Hitting "Reply" in your inbox writes straight to the lead.
        reply_to: lead.email,
        subject: `New lead: ${lead.name} - ${PATH_LABELS[lead.path] || lead.path}`,
        html: `<h2 style="margin:0 0 12px">New website lead</h2><table>${rows}</table><p style="color:#777;margin-top:16px">Reply to this email to answer ${esc(lead.name)} directly. Saved as lead #${lead.id}.</p>`
    });
}

// Only a plain first name goes into the email we send the visitor. Anyone can type
// anything into the form (including links), and this email goes to whatever address
// they entered, so nothing else they typed is repeated back in it.
const safeFirstName = (name) => {
    const first = String(name || '').trim().split(/\s+/)[0];
    return /^[\p{L}][\p{L}'-]{0,29}$/u.test(first) ? first : '';
};

const CONFIRMATIONS = {
    'no-site': {
        subject: 'Your free homepage preview is in the works',
        next: 'We are designing a homepage for your business. Within 2 business days you will get a link to see it, free and with no strings attached.'
    },
    'has-site': {
        subject: 'Your free redesign preview is in the works',
        next: 'We are looking over your current website and designing a new version of your homepage. Within 2 business days you will get a link to see it, along with a short, plain-English list of what is costing you calls today.'
    },
    'question': {
        subject: 'We got your question',
        next: 'We will get back to you within 1 business day.'
    }
};

// Instant "we got it" email to the visitor, so they know what happens next.
async function confirmToLead(lead) {
    if (!process.env.RESEND_API_KEY) return;
    const first = safeFirstName(lead.name);
    const c = CONFIRMATIONS[lead.path] || CONFIRMATIONS.question;
    const pricing = lead.path === 'question' ? '' :
        '<p>If you like what you see, we build the whole site for a flat $500 (3 pages, built to get calls). If not, no hard feelings and no follow-up calls.</p>';

    await sendEmail({
        to: lead.email,
        // Their reply comes to you, not to the no-reply address.
        ...(process.env.LEAD_NOTIFY_EMAIL ? { reply_to: process.env.LEAD_NOTIFY_EMAIL } : {}),
        subject: c.subject,
        html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1d2330;max-width:520px">
<p>Hi${first ? ` ${esc(first)}` : ''},</p>
<p>Thanks for reaching out to DeWhitt Designs. ${esc(c.next)}</p>
${pricing}
<p>Want to talk sooner? Call or text <a href="tel:+1${BUSINESS_PHONE.replace(/\D/g, '')}" style="color:#9a7b00">${esc(BUSINESS_PHONE)}</a>, or just reply to this email.</p>
<p>DeWhitt Designs<br><a href="https://dewhittdesigns.com" style="color:#9a7b00">dewhittdesigns.com</a></p>
<p style="color:#888;font-size:12px;margin-top:24px">You are getting this because someone entered this address on the form at dewhittdesigns.com. If that was not you, you can ignore this email; we won't send more.</p>
</div>`
    });
}

// @route  GET /api/leads/ping
// @desc   Tiny request the homepage sends on load to wake the server (Render's free plan sleeps when idle)
router.get('/ping', (req, res) => res.json({ ok: true }));

const optionalText = (field, max) => body(field).optional({ values: 'falsy' }).trim().isLength({ max });
const requiredOn = (path, field, max, msg) =>
    body(field, msg).if(body('path').equals(path)).trim().isLength({ min: 1, max });

// @route  POST /api/leads
// @desc   Save a lead from the website form, email the owner, and confirm to the visitor
router.post(
    '/',
    leadLimiter,
    [
        body('path', 'Please choose where you are starting').isIn(Lead.PATHS),
        body('name', 'Please enter your name').trim().isLength({ min: 1, max: 100 }),
        body('email', 'Please enter a valid email').trim().isEmail().isLength({ max: 254 }),
        body('preferredContact').optional({ values: 'falsy' }).isIn(Lead.CONTACT_METHODS),
        body('phone', 'Please enter a phone number we can call or text')
            .if((value, { req }) => value || ['call', 'text'].includes(req.body.preferredContact))
            .trim().matches(/^[0-9+().\-\s]{7,30}$/).bail()
            .custom((v) => v.replace(/\D/g, '').length >= 7),
        requiredOn('no-site', 'business', 150, 'Please enter your business name'),
        requiredOn('no-site', 'trade', 80, 'Please tell us what kind of work you do'),
        requiredOn('has-site', 'website', 200, 'Please enter your website address'),
        requiredOn('question', 'message', 2000, 'Please type your question'),
        optionalText('business', 150),
        optionalText('trade', 80),
        optionalText('serviceArea', 120),
        optionalText('foundVia', 200),
        optionalText('website', 200),
        optionalText('problems', 300),
        optionalText('message', 2000),
        optionalText('source', 50),
        optionalText('utmSource', 100),
        optionalText('utmMedium', 100),
        optionalText('utmCampaign', 100),
        optionalText('referrer', 300),
        optionalText('landingPage', 300)
    ],
    async (req, res) => {
        // Honeypot: a hidden field real visitors never see. Bots fill it in.
        // Pretend it worked so the bot moves on, but save nothing.
        if (req.body.faxNumber) {
            return res.status(201).json({ success: true });
        }

        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ success: false, errors: errors.array().map((e) => ({ field: e.path, message: e.msg })) });
        }

        const fields = ['path', 'name', 'email', 'phone', 'preferredContact', 'business', 'trade', 'serviceArea', 'foundVia',
            'website', 'problems', 'message', 'source', 'utmSource', 'utmMedium', 'utmCampaign', 'referrer', 'landingPage'];
        const data = {};
        fields.forEach((f) => { data[f] = req.body[f] || null; });

        let lead;
        try {
            lead = await Lead.create(data);
        } catch (err) {
            console.error('Lead save error:', err);
            return res.status(500).json({ success: false, message: 'Could not save your request. Please try again.' });
        }

        // The lead is safe in the database. A failed email must not turn into an error for the visitor.
        const results = await Promise.allSettled([notifyOwner(lead), confirmToLead(lead)]);
        results.forEach((r, i) => {
            if (r.status === 'rejected') console.error(`Lead ${i === 0 ? 'notification' : 'confirmation'} email failed:`, r.reason?.message);
        });

        res.status(201).json({ success: true });
    }
);

module.exports = router;
