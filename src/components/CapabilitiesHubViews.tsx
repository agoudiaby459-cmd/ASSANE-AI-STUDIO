import {
  ArrowRight,
  BookOpen,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Headphones,
  Image as ImageIcon,
  Layers,
  Mic,
  PenTool,
  Presentation,
  Sparkles,
} from 'lucide-react';

interface CapabilityHubProps {
  onOpenWithPrompt: (prompt: string) => void;
}

const MULTIMEDIA_ITEMS = [
  {
    id: 'images',
    title: 'Images & Visuels IA',
    description: 'Conception de maquettes SVG, icônes de marque, bannières et visuels adaptés à vos projets.',
    icon: ImageIcon,
    accent: 'bg-white border-slate-200 hover:border-violet-300',
    iconBg: 'bg-violet-50 border-violet-200',
    iconColor: 'text-violet-600',
    prompt:
      'Aide-moi à concevoir une identité visuelle et des icônes SVG modernes pour mon application.',
  },
  {
    id: 'presentations',
    title: 'Présentations structurées',
    description: 'Plans de slides, pitch decks investisseurs, supports de cours et contenus HTML exportables.',
    icon: Presentation,
    accent: 'bg-white border-slate-200 hover:border-emerald-300',
    iconBg: 'bg-emerald-50 border-emerald-200',
    iconColor: 'text-emerald-600',
    prompt:
      'Crée une présentation HTML interactive professionnelle de 6 diapositives pour présenter mon projet avec navigation clavier et mode plein écran.',
  },
  {
    id: 'files',
    title: 'Transformation de fichiers',
    description: 'Génération et structuration de documents PDF/HTML, tableaux CSV/Excel et rapports Markdown.',
    icon: FileSpreadsheet,
    accent: 'bg-white border-slate-200 hover:border-amber-300',
    iconBg: 'bg-amber-50 border-amber-200',
    iconColor: 'text-amber-600',
    prompt:
      'Aide-moi à transformer et structurer un fichier de données (CSV, JSON, Markdown ou rapport imprimable HTML/PDF) pour mon projet.',
  },
  {
    id: 'audio',
    title: 'Audio & Scripts vocaux',
    description: 'Rédaction de scripts podcast, voix-off pédagogiques, résumés audio et interfaces lecteurs web.',
    icon: Headphones,
    accent: 'bg-white border-slate-200 hover:border-sky-300',
    iconBg: 'bg-sky-50 border-sky-200',
    iconColor: 'text-sky-600',
    prompt:
      'Rédige un script audio clair et structuré (podcast ou tutoriel) et propose une interface web lecteur audio moderne si besoin.',
  },
];

const EDUCATION_ITEMS = [
  {
    id: 'subjects',
    title: 'Enseignement multi-matières',
    description: 'Mathématiques, physique, informatique, histoire, langues et économie expliquées progressivement.',
    icon: BookOpen,
    accent: 'bg-white border-slate-200 hover:border-indigo-300',
    iconBg: 'bg-indigo-50 border-indigo-200',
    iconColor: 'text-indigo-600',
    prompt:
      'Agis comme un professeur pédagogue. Explique-moi un concept étape par étape avec des exemples concrets et un mini-quiz de vérification.',
  },
  {
    id: 'exercises',
    title: 'Explication d’exercices',
    description: 'Décomposition guidée des énoncés, méthode de résolution pas à pas et correction détaillée.',
    icon: Layers,
    accent: 'bg-white border-slate-200 hover:border-violet-300',
    iconBg: 'bg-violet-50 border-violet-200',
    iconColor: 'text-violet-600',
    prompt:
      'Voici un exercice que je souhaite comprendre. Ne donne pas seulement la réponse : détaille la méthode, chaque étape et les erreurs fréquentes à éviter.',
  },
  {
    id: 'essays',
    title: 'Correction de dissertations',
    description: 'Analyse du plan, cohérence de l’argumentation, style, orthographe et pistes d’amélioration.',
    icon: PenTool,
    accent: 'bg-white border-slate-200 hover:border-emerald-300',
    iconBg: 'bg-emerald-50 border-emerald-200',
    iconColor: 'text-emerald-600',
    prompt:
      'Corrige ma dissertation de façon constructive : évalue la problématique, le plan, la syntaxe et propose une version améliorée des passages faibles.',
  },
  {
    id: 'coaching',
    title: 'Accompagnement pédagogique',
    description: 'Planning de révision personnalisé, fiches de synthèse et préparation aux examens.',
    icon: GraduationCap,
    accent: 'bg-white border-slate-200 hover:border-amber-300',
    iconBg: 'bg-amber-50 border-amber-200',
    iconColor: 'text-amber-600',
    prompt:
      'Élabore un plan de révision structuré sur 7 jours avec objectifs quotidiens, fiches clés et questions d’entraînement.',
  },
];

export function MultimediaHubView({ onOpenWithPrompt }: CapabilityHubProps) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Création multimédia</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Atelier Multimédia ASSANE AI
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Lancez des créations visuelles SVG, des présentations HTML interactives, des transformations de fichiers et des scripts audio directement avec ASSANE AI.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            onOpenWithPrompt(
              'Aide-moi à planifier et créer un contenu multimédia complet (visuels, présentation ou fichier structuré) pour mon projet.'
            )
          }
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-full bg-slate-900 hover:bg-slate-800 text-white shrink-0 transition-all"
        >
          <span>Ouvrir dans le Chat IA</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {MULTIMEDIA_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenWithPrompt(item.prompt)}
              className={`text-left rounded-2xl border shadow-xs p-5 hover:shadow-md transition-all group ${item.accent}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${item.iconBg}`}>
                  <Icon className={`w-5 h-5 ${item.iconColor}`} />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-all" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900">{item.title}</h2>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{item.description}</p>
            </button>
          );
        })}
      </div>

      <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex items-center gap-3 text-xs text-slate-600">
        <Mic className="w-4 h-4 text-indigo-600 shrink-0" />
        <span>
          Transparence : la synthèse audio MP3 native et l’export binaire PPTX/DOCX nécessitent des workers spécialisés. Cet atelier génère de véritables fichiers exploitables (SVG, HTML, Markdown, CSV, JSON, scripts structurés) via votre moteur IA configuré.
        </span>
      </div>
    </div>
  );
}

export function EducationHubView({ onOpenWithPrompt }: CapabilityHubProps) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white border border-slate-200 shadow-xs p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600">
            <GraduationCap className="w-3.5 h-3.5" />
            <span>Éducation & Pédagogie</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Espace Éducatif ASSANE AI
          </h1>
          <p className="text-sm text-slate-600 max-w-2xl">
            Apprenez, révisez et progressez grâce à des explications structurées, des corrections argumentées et un accompagnement adapté à votre niveau.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            onOpenWithPrompt(
              'Je souhaite être accompagné dans mon apprentissage. Demande-moi d’abord la matière, mon niveau et mon objectif.'
            )
          }
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-full bg-slate-900 hover:bg-slate-800 text-white shrink-0 transition-all"
        >
          <span>Démarrer une séance</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {EDUCATION_ITEMS.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenWithPrompt(item.prompt)}
              className={`text-left rounded-2xl border shadow-xs p-5 hover:shadow-md transition-all group ${item.accent}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${item.iconBg}`}>
                  <Icon className={`w-5 h-5 ${item.iconColor}`} />
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 group-hover:translate-x-0.5 transition-all" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900">{item.title}</h2>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">{item.description}</p>
            </button>
          );
        })}
      </div>

      <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex items-center gap-3 text-xs text-slate-600">
        <FileText className="w-4 h-4 text-violet-600 shrink-0" />
        <span>
          Astuce : dans le Chat IA, utilisez « Importer fichier / image » pour joindre un énoncé ou un brouillon de dissertation à analyser.
        </span>
      </div>
    </div>
  );
}
