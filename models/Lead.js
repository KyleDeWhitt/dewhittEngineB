const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

// A sales lead from the homepage "free homepage preview" form.
// (Not a user account - these are people who have not signed up for anything.)
const Lead = sequelize.define('Lead', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    // Which way they came in, from the form's first question:
    // no-site (wants a homepage preview) | has-site (wants a redesign preview + review) | question
    path: {
        type: DataTypes.STRING(20),
        allowNull: false
    },
    name: {
        type: DataTypes.STRING(100),
        allowNull: false
    },
    email: {
        type: DataTypes.STRING(254),
        allowNull: false
    },
    phone: {
        type: DataTypes.STRING(30),
        allowNull: true
    },
    // call | text | email
    preferredContact: {
        type: DataTypes.STRING(10),
        allowNull: true
    },
    business: {
        type: DataTypes.STRING(150),
        allowNull: true
    },
    // What they do, in their words: "roofing", "decks and fences"
    trade: {
        type: DataTypes.STRING(80),
        allowNull: true
    },
    // Where they work: "Portland and Gresham"
    serviceArea: {
        type: DataTypes.STRING(120),
        allowNull: true
    },
    // How customers find them today (no-site path), comma separated
    foundVia: {
        type: DataTypes.STRING(200),
        allowNull: true
    },
    // Their current website (has-site path)
    website: {
        type: DataTypes.STRING(200),
        allowNull: true
    },
    // What is wrong with their current site (has-site path), comma separated
    problems: {
        type: DataTypes.STRING(300),
        allowNull: true
    },
    message: {
        type: DataTypes.TEXT,
        allowNull: true
    },
    // Where on the site the form was submitted from (e.g. "home")
    source: {
        type: DataTypes.STRING(50),
        allowNull: true
    },
    // How the visitor found the site, from the link they arrived on:
    // ?utm_source=instagram&utm_medium=social&utm_campaign=bio, or the site that linked to us.
    utmSource: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    utmMedium: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    utmCampaign: {
        type: DataTypes.STRING(100),
        allowNull: true
    },
    referrer: {
        type: DataTypes.STRING(300),
        allowNull: true
    },
    // The first page they landed on, e.g. "/?utm_source=tiktok"
    landingPage: {
        type: DataTypes.STRING(300),
        allowNull: true
    },
    // Pipeline stage you can update by hand (see STATUSES below)
    status: {
        type: DataTypes.STRING(30),
        allowNull: false,
        defaultValue: 'New'
    },
    // Your private notes from the admin dashboard
    notes: {
        type: DataTypes.TEXT,
        allowNull: true
    }
});

// The pipeline stages, in order. The admin dashboard offers exactly these.
Lead.STATUSES = ['New', 'Contacted', 'Preview sent', 'Call booked', 'Won', 'Lost'];
Lead.PATHS = ['no-site', 'has-site', 'question'];
Lead.CONTACT_METHODS = ['call', 'text', 'email'];

module.exports = Lead;
