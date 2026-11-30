const express = require('express');
const router = express.Router();
const User = require('../models/User');
const Project = require('../models/Project');
const Lead = require('../models/Lead');
const { protect } = require('../middleware/auth');

// Middleware: Only allow users with role="admin"
const adminOnly = (req, res, next) => {
    if (req.user && req.user.role === 'admin') {
        next();
    } else {
        res.status(401).json({ message: 'Not authorized as admin' });
    }
};

// GET /api/admin/clients - List all clients and their projects
router.get('/clients', protect, adminOnly, async (req, res) => {
    try {
        const clients = await User.findAll({
            where: { role: 'Member' },
            include: [Project], // Join with Project table
            attributes: { exclude: ['password'] }
        });
        res.json(clients);
    } catch (error) {
        res.status(500).json({ message: 'Server Error' });
    }
});

// PUT /api/admin/project/:userId - Update a client's project
router.put('/project/:userId', protect, adminOnly, async (req, res) => {
    try {
        const { name, status, progress, nextInvoiceDate, subscriptionAmount } = req.body;
        
        // Find project or create one if it doesn't exist
        const [project, created] = await Project.findOrCreate({
            where: { userId: req.params.userId },
            defaults: { name, status, progress, nextInvoiceDate, subscriptionAmount }
        });

        if (!created) {
            // Only update fields that were actually sent in the request
            if (name !== undefined) project.name = name;
            if (status !== undefined) project.status = status;
            if (progress !== undefined) project.progress = progress;
            if (nextInvoiceDate !== undefined) project.nextInvoiceDate = nextInvoiceDate;
            if (subscriptionAmount !== undefined) project.subscriptionAmount = subscriptionAmount;
            
            await project.save();
        }

        res.json({ success: true, project });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Update failed' });
    }
});

// GET /api/admin/leads - Every website lead, newest first
router.get('/leads', protect, adminOnly, async (req, res) => {
    try {
        const leads = await Lead.findAll({ order: [['createdAt', 'DESC']] });
        res.json({ success: true, statuses: Lead.STATUSES, leads });
    } catch (error) {
        console.error('Admin leads error:', error);
        res.status(500).json({ message: 'Failed to load leads.' });
    }
});

// PUT /api/admin/leads/:id - Move a lead through the pipeline and keep notes
router.put('/leads/:id', protect, adminOnly, async (req, res) => {
    try {
        const lead = await Lead.findByPk(req.params.id);
        if (!lead) return res.status(404).json({ message: 'Lead not found.' });

        const { status, notes } = req.body;
        if (status !== undefined) {
            if (!Lead.STATUSES.includes(status)) return res.status(400).json({ message: 'Unknown status.' });
            lead.status = status;
        }
        if (notes !== undefined) {
            if (typeof notes !== 'string' || notes.length > 5000) return res.status(400).json({ message: 'Notes must be under 5000 characters.' });
            lead.notes = notes.trim() || null;
        }
        await lead.save();
        res.json({ success: true, lead });
    } catch (error) {
        console.error('Admin lead update error:', error);
        res.status(500).json({ message: 'Update failed.' });
    }
});

module.exports = router;