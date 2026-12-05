import SystemSettings from '../models/SystemSettings.js';
import upload from '../middleware/upload.middleware.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { isCloudinaryConfigured } from '../../config/cloudinary.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const publicDir = path.join(__dirname, '../../../public');
const sliderManifestPath = path.join(publicDir, 'sliders.json');

const getManifest = () => {
    if (!fs.existsSync(sliderManifestPath)) return null;
    try {
        return JSON.parse(fs.readFileSync(sliderManifestPath, 'utf8'));
    } catch {
        return null;
    }
};

const saveManifest = (sliders) => {
    fs.writeFileSync(sliderManifestPath, JSON.stringify(sliders, null, 2));
};

const getDefaultSliders = () => {
    const dir = path.join(publicDir, 'images/slider');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir)
        .filter(name => /\.(jpe?g|png|webp|avif)$/i.test(name))
        .sort()
        .map((name, index) => ({
            id: `default-${index}-${name}`,
            src: `/images/slider/${name}`,
            alt: name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '),
            enabled: true,
            order: index,
            removable: false
        }));
};

export const getSliders = async (req, res) => {
    const sliders = getManifest() || getDefaultSliders();
    res.json(sliders.filter(slider => slider.enabled !== false).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
};

export const getSettings = async (req, res) => {
    try {
        let settings = await SystemSettings.findOne();
        if (!settings) {
            // Create default settings if not exists
            settings = await SystemSettings.create({
                appName: 'Salon E-Comm'
            });
        }
        res.json(settings);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const updateSettings = async (req, res) => {
    try {
        let updateData = { ...req.body };

        if (req.body.data) {
            try {
                const parsedData = JSON.parse(req.body.data);
                updateData = { ...updateData, ...parsedData };
            } catch (e) {
                console.warn('Failed to parse req.body.data JSON:', e);
            }
        }

        if (req.file) {
            let fileUrl = '';
            if (req.file.path && req.file.path.startsWith('http')) {
                fileUrl = req.file.path;
            } else {
                const protocol = req.protocol;
                const host = req.get('host');
                if (req.file.filename) {
                    fileUrl = `${protocol}://${host}/uploads/${req.file.filename}`;
                }
            }
            if (fileUrl) {
                updateData.logoUrl = fileUrl;
            }
        }

        let settings = await SystemSettings.findOne();
        if (!settings) {
            settings = new SystemSettings(updateData);
        } else {
            Object.assign(settings, updateData);
        }

        await settings.save();
        res.json(settings);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const addSliders = async (req, res) => {
    try {
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ message: 'At least one image is required.' });
        }

        let sliders = getManifest() || getDefaultSliders();
        const added = req.files.map((file, index) => {
            let src;
            if (isCloudinaryConfigured && file.path) {
                src = file.path;
            } else if (file.filename) {
                src = `${req.protocol}://${req.get('host')}/uploads/${file.filename}`;
            }
            if (!src) return null;
            return {
                id: `slider-${Date.now()}-${index}`,
                src,
                alt: req.body.alt || file.originalname.replace(/\.[^.]+$/, ''),
                enabled: true,
                order: sliders.length + index,
                removable: true
            };
        }).filter(Boolean);

        if (added.length === 0) {
            return res.status(400).json({ message: 'No valid image was uploaded.' });
        }
        sliders = [...sliders, ...added];
        saveManifest(sliders);
        res.status(201).json(sliders);
    } catch (error) {
        res.status(400).json({ message: error.message });
    }
};

export const updateSlider = async (req, res) => {
    let sliders = getManifest() || getDefaultSliders();
    const index = sliders.findIndex(slider => slider.id === req.params.id);
    if (index < 0) return res.status(404).json({ message: 'Slider image not found.' });

    if (req.body.alt !== undefined) sliders[index].alt = String(req.body.alt);
    if (req.body.enabled !== undefined) sliders[index].enabled = req.body.enabled === true || req.body.enabled === 'true';
    if (req.body.order !== undefined) sliders[index].order = Number(req.body.order);

    saveManifest(sliders);
    res.json(sliders);
};

export const deleteSlider = async (req, res) => {
    let sliders = getManifest() || getDefaultSliders();
    const slider = sliders.find(item => item.id === req.params.id);
    if (!slider) return res.status(404).json({ message: 'Slider image not found.' });
    sliders = sliders.filter(item => item.id !== req.params.id);
    saveManifest(sliders);
    res.json(sliders);
};
