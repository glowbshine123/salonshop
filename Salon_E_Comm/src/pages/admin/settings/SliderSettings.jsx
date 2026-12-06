import React, { useEffect, useRef, useState } from 'react';
import { settingsAPI } from '../../../services/apiService';
import toast from 'react-hot-toast';

export default function SliderSettings() {
    const [sliders, setSliders] = useState([]);
    const [previews, setPreviews] = useState([]);
    const [files, setFiles] = useState([]);
    const [alt, setAlt] = useState('');
    const [loading, setLoading] = useState(false);
    const inputRef = useRef(null);

    const load = async () => {
        try {
            const res = await settingsAPI.getSliders();
            setSliders(res.data || []);
        } catch {
            toast.error('Failed to load homepage slider images');
        }
    };

    useEffect(() => { load(); }, []);

    const handleFiles = (event) => {
        const selected = Array.from(event.target.files || []);
        const valid = selected.filter(file => ['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type) && file.size <= 5 * 1024 * 1024);
        if (valid.length !== selected.length) toast.error('Only JPG, PNG, WEBP or AVIF images up to 5 MB are allowed.');
        setFiles(valid);
        setPreviews(valid.map(file => URL.createObjectURL(file)));
    };

    const upload = async () => {
        if (!files.length) return;
        setLoading(true);
        try {
            await settingsAPI.addSlider(files, alt);
            setFiles([]);
            setPreviews([]);
            setAlt('');
            if (inputRef.current) inputRef.current.value = '';
            toast.success('Slider images uploaded');
            await load();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to upload slider images');
        } finally {
            setLoading(false);
        }
    };

    const remove = async (slider) => {
        if (!window.confirm('Delete this slider image?')) return;
        try {
            await settingsAPI.deleteSlider(slider.id);
            toast.success('Slider image deleted');
            await load();
        } catch (err) {
            toast.error(err.response?.data?.message || 'Failed to delete slider image');
        }
    };

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-black">Homepage Slider</h2>
                <p className="text-sm text-neutral-500">Upload and manage public homepage images.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-4">
                <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple onChange={handleFiles} />
                <input value={alt} onChange={e => setAlt(e.target.value)} placeholder="Image description" className="border rounded-md px-3 py-2" />
            </div>

            {previews.length > 0 && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {previews.map((src, index) => (
                        <img key={src} src={src} alt={`Preview ${index + 1}`} className="w-full aspect-video object-cover rounded-md border" />
                    ))}
                </div>
            )}
            <button onClick={upload} disabled={!files.length || loading} className="px-5 py-3 rounded-md bg-primary text-white font-black text-xs uppercase disabled:opacity-50">
                {loading ? 'Uploading...' : 'Upload Images'}
            </button>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {sliders.map(slider => (
                    <div key={slider.id} className="border rounded-lg overflow-hidden">
                        <img src={slider.src} alt={slider.alt} className="w-full aspect-video object-cover" />
                        <div className="p-3 space-y-3">
                            <input
                                value={slider.alt || ''}
                                onChange={e => setSliders(items => items.map(item => item.id === slider.id ? { ...item, alt: e.target.value } : item))}
                                className="w-full border rounded px-2 py-1 text-sm"
                            />
                            <label className="flex items-center gap-2 text-xs font-bold">
                                <input
                                    type="checkbox"
                                    checked={slider.enabled !== false}
                                    onChange={e => setSliders(items => items.map(item => item.id === slider.id ? { ...item, enabled: e.target.checked } : item))}
                                />
                                Enabled
                            </label>
                            <div className="flex items-center justify-between">
                                <button
                                    onClick={async () => {
                                        await settingsAPI.updateSlider(slider.id, { alt: slider.alt, enabled: slider.enabled });
                                        toast.success('Slider updated');
                                    }}
                                    className="text-xs font-bold text-primary"
                                >Save</button>
                                <button onClick={() => remove(slider)} className="text-xs font-bold text-destructive">Delete</button>
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
