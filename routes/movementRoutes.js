// Form-check clips: clients send body-tracking data from a filmed set, the coach reviews it.
// Mounted at /api/movement. Uses its own larger JSON body limit (see server.js).
const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const User = require('../models/User');
const MovementClip = require('../models/MovementClip');

const MAX_POSE_BYTES = 4 * 1024 * 1024;   // ~60 s at 15 fps is well under 1 MB
const MAX_STILL_BYTES = 200 * 1024;       // per still frame (data URL)
const MAX_STILLS = 2;
const VIEWS = ['side', 'front'];

const coachOnly = (req, res, next) => {
    if (req.user && req.user.role === 'admin') return next();
    return res.status(403).json({ message: 'Coach access only.' });
};

const pad = (n) => String(n).padStart(2, '0');
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

const parse = (s, fallback) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// Shape a clip for the client. `full` includes the heavy pose data and stills.
function present(clip, { full = false, withUser = false } = {}) {
    const out = {
        id: clip.id,
        userId: clip.userId,
        exercise: clip.exercise,
        view: clip.view,
        date: clip.date,
        durationSec: clip.durationSec,
        metrics: parse(clip.metrics, null),
        clientNote: clip.clientNote,
        coachNote: clip.coachNote,
        status: clip.status,
        reviewedAt: clip.reviewedAt,
        createdAt: clip.createdAt,
    };
    if (full) {
        out.poseData = parse(clip.poseData, null);
        out.stills = parse(clip.stills, []);
    }
    if (withUser && clip.User) {
        out.client = { id: clip.User.id, firstName: clip.User.first_name, lastName: clip.User.last_name };
    }
    return out;
}

const LIST_ATTRS = { exclude: ['poseData', 'stills'] };

// --- POST /api/movement/clips (client sends a clip) ---
router.post('/clips', protect, async (req, res) => {
    try {
        const { exercise, view, date, durationSec, poseData, metrics, stills, clientNote } = req.body || {};
        if (!exercise || typeof exercise !== 'string') return res.status(400).json({ message: 'Exercise is required.' });
        if (!poseData || !Array.isArray(poseData.frames) || poseData.frames.length === 0) {
            return res.status(400).json({ message: 'No movement data in this clip.' });
        }
        const poseStr = JSON.stringify(poseData);
        if (poseStr.length > MAX_POSE_BYTES) return res.status(413).json({ message: 'Clip is too long. Keep it under a minute.' });

        const cleanStills = (Array.isArray(stills) ? stills : [])
            .filter(s => s && typeof s.src === 'string' && s.src.startsWith('data:image/jpeg;base64,') && s.src.length <= MAX_STILL_BYTES)
            .slice(0, MAX_STILLS)
            .map(s => ({ label: String(s.label || '').slice(0, 40), t: Number(s.t) || 0, src: s.src }));

        const clip = await MovementClip.create({
            userId: req.user.id,
            exercise: exercise.slice(0, 80),
            view: VIEWS.includes(view) ? view : 'side',
            date: /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : todayStr(),
            durationSec: Number(durationSec) || 0,
            poseData: poseStr,
            metrics: metrics ? JSON.stringify(metrics).slice(0, 60000) : null,
            stills: JSON.stringify(cleanStills),
            clientNote: clientNote ? String(clientNote).slice(0, 1000) : null,
        });
        res.status(201).json({ success: true, clip: present(clip) });
    } catch (err) {
        console.error('Save movement clip error:', err);
        res.status(500).json({ message: 'Failed to save clip.' });
    }
});

// --- GET /api/movement/clips (client's own clips, newest first) ---
router.get('/clips', protect, async (req, res) => {
    try {
        const clips = await MovementClip.findAll({
            where: { userId: req.user.id },
            attributes: LIST_ATTRS,
            order: [['createdAt', 'DESC']],
            limit: 50,
        });
        res.json({ success: true, clips: clips.map(c => present(c)) });
    } catch (err) {
        console.error('List movement clips error:', err);
        res.status(500).json({ message: 'Failed to load clips.' });
    }
});

// --- DELETE /api/movement/clips/:id (client deletes their own clip) ---
router.delete('/clips/:id', protect, async (req, res) => {
    try {
        const clip = await MovementClip.findOne({ where: { id: req.params.id, userId: req.user.id } });
        if (!clip) return res.status(404).json({ message: 'Clip not found.' });
        await clip.destroy();
        res.json({ success: true });
    } catch (err) {
        console.error('Delete movement clip error:', err);
        res.status(500).json({ message: 'Failed to delete clip.' });
    }
});

// --- GET /api/movement/coach/clips?status=new|reviewed&userId= (coach inbox) ---
router.get('/coach/clips', protect, coachOnly, async (req, res) => {
    try {
        const where = {};
        if (['new', 'reviewed'].includes(req.query.status)) where.status = req.query.status;
        if (req.query.userId) where.userId = Number(req.query.userId) || 0;
        const clips = await MovementClip.findAll({
            where,
            attributes: LIST_ATTRS,
            include: [{ model: User, attributes: ['id', 'first_name', 'last_name'] }],
            order: [['createdAt', 'DESC']],
            limit: 200,
        });
        res.json({ success: true, clips: clips.map(c => present(c, { withUser: true })) });
    } catch (err) {
        console.error('Coach list clips error:', err);
        res.status(500).json({ message: 'Failed to load clips.' });
    }
});

// --- GET /api/movement/coach/clips/:id (full clip for review) ---
router.get('/coach/clips/:id', protect, coachOnly, async (req, res) => {
    try {
        const clip = await MovementClip.findByPk(req.params.id, {
            include: [{ model: User, attributes: ['id', 'first_name', 'last_name'] }],
        });
        if (!clip) return res.status(404).json({ message: 'Clip not found.' });
        res.json({ success: true, clip: present(clip, { full: true, withUser: true }) });
    } catch (err) {
        console.error('Coach get clip error:', err);
        res.status(500).json({ message: 'Failed to load clip.' });
    }
});

// --- PUT /api/movement/coach/clips/:id (coach notes / mark reviewed) ---
router.put('/coach/clips/:id', protect, coachOnly, async (req, res) => {
    try {
        const clip = await MovementClip.findByPk(req.params.id);
        if (!clip) return res.status(404).json({ message: 'Clip not found.' });
        const { coachNote, status } = req.body || {};
        if (coachNote !== undefined) clip.coachNote = coachNote ? String(coachNote).slice(0, 10000) : null;
        if (status === 'reviewed' && clip.status !== 'reviewed') { clip.status = 'reviewed'; clip.reviewedAt = new Date(); }
        if (status === 'new') { clip.status = 'new'; clip.reviewedAt = null; }
        await clip.save();
        res.json({ success: true, clip: present(clip) });
    } catch (err) {
        console.error('Coach update clip error:', err);
        res.status(500).json({ message: 'Failed to update clip.' });
    }
});

module.exports = router;
