-- Schéma PostgreSQL / Supabase pour ASSANE LinkConverter
-- Créé par ASSANE MOUSSA GOUDIABY

CREATE TABLE IF NOT EXISTS public.downloads (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    original_url TEXT NOT NULL,
    converted_url TEXT NOT NULL,
    file_name TEXT,
    file_size BIGINT,
    status VARCHAR(50) DEFAULT 'completed' NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Index pour performances
CREATE INDEX IF NOT EXISTS idx_downloads_created_at ON public.downloads(created_at DESC);

-- RLS (Row Level Security)
ALTER TABLE public.downloads ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Permettre lecture publique des telechargements" ON public.downloads
    FOR SELECT USING (true);

CREATE POLICY "Permettre insertion publique des telechargements" ON public.downloads
    FOR INSERT WITH CHECK (true);

CREATE POLICY "Permettre suppression publique des telechargements" ON public.downloads
    FOR DELETE USING (true);
