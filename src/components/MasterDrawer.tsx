import React, { useMemo, useState } from 'react';
import {
  X,
  UserPlus,
  Users,
  FlaskConical,
  PlusCircle,
  LogIn,
  Copy,
  Check,
  Trash2,
  Eye,
  EyeOff,
  KeyRound,
  Minus,
  Plus,
  Search,
  Sparkles,
  BookOpen,
  Pencil,
  BookmarkPlus,
  Upload,
  Package,
  Layers,
  ChevronDown,
  ChevronUp,
  FileCode2,
  Download,
  Globe,
  Loader2,
  Power,
  ShieldCheck,
  Radio,
  RefreshCw,
  Link2,
  FileSpreadsheet,
  Archive,
  ArrowUpDown,
} from 'lucide-react';
import { gameTransport, type P2PStatusSnapshot } from '../services/gameTransport.ts';
import { downloadLauncherHtml, downloadStandaloneAppHtml } from '../utils/launcherHtml';
import {
  COMMON_EFFECT_SYMBOLS_COUNT,
  EFFECT_COLORS,
  EFFECT_SYMBOLS,
  getCategoryStyle,
} from '../constants/alchemyDefaults.ts';
import type {
  BoardHexEntry,
  CustomCategoryDefinition,
  CustomEffectDefinition,
  EffectSymbolId,
  HexCell,
  IngredientDefinition,
  PlayerSummary,
  PublicBrewedPotion,
} from '../types/alchemy.ts';
import { formatEffectText, resolvePotionEffectDisplay } from '../utils/effectFormat.ts';
import {
  buildBoardCsv,
  buildCategoriesCsv,
  buildEffectsCsv,
  buildIngredientsCsv,
  buildPlayersCsv,
  buildRecipesCsv,
  downloadTextFile,
  exportEntityJsonFile,
  exportFullDatabaseZip,
  parseSmartImportFile,
  type ExportDatabasePayload,
  type ExportEntityKind,
} from '../utils/exportImport.ts';
import { getDefaultPrepState, getIngredientPattern } from '../utils/hexGrid.ts';
import { compressImageToDataUrl } from '../utils/imageUpload.ts';
import { EffectIcon } from './EffectIcon';
import { FixedPatternMiniSvg } from './IngredientCard';

interface MasterDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  token: string;
  players: PlayerSummary[];
  categories: CustomCategoryDefinition[];
  effectsCatalog: Record<string, CustomEffectDefinition>;
  ingredients: IngredientDefinition[];
  potions: PublicBrewedPotion[];
  boardHexes: Record<string, BoardHexEntry>;
  discoveredHexKeysByPlayer?: Record<string, string[]>;
  selectedHex: HexCell | null;
  onImpersonate: (playerId: string) => void;
  onApplyPotion: (potionId: string) => void;
  onRevealPotion?: (potionId: string) => Promise<void>;
  onOpenRecipeBook: () => void;
  onOpenIngredientBuilder: (editing: IngredientDefinition | null) => void;
  onToast: (msg: string) => void;
}

type MasterTab = 'players' | 'potions' | 'hex' | 'ingredients';

export const MasterDrawer: React.FC<MasterDrawerProps> = ({
  isOpen,
  onClose,
  token,
  players,
  categories,
  effectsCatalog,
  ingredients,
  potions,
  boardHexes,
  discoveredHexKeysByPlayer,
  selectedHex,
  onImpersonate,
  onApplyPotion,
  onRevealPotion,
  onOpenRecipeBook,
  onOpenIngredientBuilder,
  onToast,
}) => {
  const [tab, setTab] = useState<MasterTab>(selectedHex ? 'hex' : 'players');

  React.useEffect(() => {
    if (selectedHex) setTab('hex');
  }, [selectedHex?.key]);

  const effectList = useMemo(() => Object.values(effectsCatalog), [effectsCatalog]);

  // --- Hex Editor & Custom Effect State ---
  const existingHex = selectedHex ? boardHexes[selectedHex.key] : undefined;
  const [hexKind, setHexKind] = useState<'effect' | 'solvent' | 'empty'>(
    existingHex?.kind ?? 'effect'
  );
  const [hexEffectId, setHexEffectId] = useState<string>(existingHex?.effectId ?? '');
  const [hexSolventName, setHexSolventName] = useState(existingHex?.solventName ?? 'Растворитель');
  const [hexSolventImageUrl, setHexSolventImageUrl] = useState<string | undefined>(
    existingHex?.solventImageUrl
  );
  const [hexToxicityCap, setHexToxicityCap] = useState(existingHex?.toxicityCapacity ?? 4);
  const [hexVisible, setHexVisible] = useState(existingHex?.visibleToPlayers ?? true);

  // Create / edit custom effect form
  const [showCreateEffect, setShowCreateEffect] = useState(false);
  const [editingEffectId, setEditingEffectId] = useState<string | null>(null);
  const [effName, setEffName] = useState('');
  const [effDesc, setEffDesc] = useState('');
  const [effTemplate, setEffTemplate] = useState('');
  const [effSymbol, setEffSymbol] = useState<EffectSymbolId>('drop');
  const [effColor, setEffColor] = useState<string>(EFFECT_COLORS[0]);
  const [effImageUrl, setEffImageUrl] = useState<string | undefined>(undefined);
  const [effLevels, setEffLevels] = useState<[string, string, string, string, string]>([
    '',
    '',
    '',
    '',
    '',
  ]);
  const [showLevelDescs, setShowLevelDescs] = useState(true);
  const [showPotionEffectDetails, setShowPotionEffectDetails] = useState(true);
  const [effSearch, setEffSearch] = useState('');
  const [ingBaseSearch, setIngBaseSearch] = useState('');
  const [ingBaseSort, setIngBaseSort] = useState<
    'default' | 'name_asc' | 'name_desc' | 'category' | 'toxicity_asc' | 'toxicity_desc' | 'elements_asc' | 'elements_desc'
  >('default');

  const filteredEffectList = useMemo(() => {
    const q = effSearch.trim().toLowerCase();
    if (!q) return effectList;
    return effectList.filter((eff) => {
      const levelsText = Array.isArray(eff.levelDescriptions)
        ? eff.levelDescriptions.join(' ').toLowerCase()
        : '';
      return (
        eff.name.toLowerCase().includes(q) ||
        (eff.shortDesc || '').toLowerCase().includes(q) ||
        (eff.effectTemplate || '').toLowerCase().includes(q) ||
        levelsText.includes(q)
      );
    });
  }, [effectList, effSearch]);

  const filteredMasterIngredients = useMemo(() => {
    const q = ingBaseSearch.trim().toLowerCase();
    const base = !q
      ? ingredients
      : ingredients.filter(
          (ing) =>
            ing.name.toLowerCase().includes(q) ||
            ing.categoryLabel.toLowerCase().includes(q) ||
            (ing.description || '').toLowerCase().includes(q)
        );
    if (ingBaseSort === 'default') return base;
    const copy = [...base];
    const getElements = (ing: IngredientDefinition) => {
      const pat = getIngredientPattern(ing);
      return pat.segments.length + pat.benzeneRings.length;
    };
    copy.sort((a, b) => {
      switch (ingBaseSort) {
        case 'name_asc':
          return a.name.localeCompare(b.name, 'ru');
        case 'name_desc':
          return b.name.localeCompare(a.name, 'ru');
        case 'category': {
          const catCmp = a.categoryLabel.localeCompare(b.categoryLabel, 'ru');
          return catCmp !== 0 ? catCmp : a.name.localeCompare(b.name, 'ru');
        }
        case 'toxicity_asc':
          return a.toxicity - b.toxicity || a.name.localeCompare(b.name, 'ru');
        case 'toxicity_desc':
          return b.toxicity - a.toxicity || a.name.localeCompare(b.name, 'ru');
        case 'elements_asc':
          return getElements(a) - getElements(b) || a.name.localeCompare(b.name, 'ru');
        case 'elements_desc':
          return getElements(b) - getElements(a) || a.name.localeCompare(b.name, 'ru');
        default:
          return 0;
      }
    });
    return copy;
  }, [ingredients, ingBaseSearch, ingBaseSort]);

  React.useEffect(() => {
    if (!selectedHex) return;
    const entry = boardHexes[selectedHex.key];
    if (entry) {
      setHexKind(entry.kind);
      if (entry.effectId) setHexEffectId(entry.effectId);
      setHexSolventName(entry.solventName ?? 'Растворитель');
      setHexSolventImageUrl(entry.solventImageUrl);
      setHexToxicityCap(entry.toxicityCapacity ?? 4);
      setHexVisible(entry.visibleToPlayers !== false);
    } else {
      setHexKind('effect');
      setHexSolventImageUrl(undefined);
      if (!hexEffectId && effectList.length > 0) {
        setHexEffectId(effectList[0].id);
      }
    }
  }, [selectedHex, boardHexes]);

  React.useEffect(() => {
    if (!hexEffectId && effectList.length > 0) {
      setHexEffectId(effectList[0].id);
    }
  }, [effectList, hexEffectId]);

  // --- Players State ---
  const [newPlayerName, setNewPlayerName] = useState('');
  const [newPlayerCode, setNewPlayerCode] = useState('');
  const [showNewPlayerCode, setShowNewPlayerCode] = useState(false);
  const [newPlayerLevel, setNewPlayerLevel] = useState(1);
  const [newPlayerToxMod, setNewPlayerToxMod] = useState(0);
  const [issuedCodeBanner, setIssuedCodeBanner] = useState<{ name: string; code: string } | null>(
    null
  );
  const [copiedCode, setCopiedCode] = useState(false);
  const [expandedPlayerId, setExpandedPlayerId] = useState<string | null>(null);
  const [revealedPlayerCodes, setRevealedPlayerCodes] = useState<Record<string, boolean>>({});
  const [editingCodePlayerId, setEditingCodePlayerId] = useState<string | null>(null);
  const [editingCodeValue, setEditingCodeValue] = useState('');
  const [showEditCodeText, setShowEditCodeText] = useState(true);
  const [confirmDeletePlayerId, setConfirmDeletePlayerId] = useState<string | null>(null);
  const [invSearchByPlayer, setInvSearchByPlayer] = useState<Record<string, string>>({});
  const [invCatByPlayer, setInvCatByPlayer] = useState<Record<string, string>>({});
  const [openCatalogByPlayer, setOpenCatalogByPlayer] = useState<Record<string, boolean>>({});
  const [newBagItemNameByPlayer, setNewBagItemNameByPlayer] = useState<Record<string, string>>({});
  const [newBagItemNotesByPlayer, setNewBagItemNotesByPlayer] = useState<Record<string, string>>({});
  const [newBagItemQtyByPlayer, setNewBagItemQtyByPlayer] = useState<Record<string, number>>({});

  // --- Custom Category Manager ---
  const [catName, setCatName] = useState('');
  const [catSingular, setCatSingular] = useState('');
  const [catAccent, setCatAccent] = useState<string>(EFFECT_COLORS[4]);
  const [catIcon, setCatIcon] = useState<EffectSymbolId>('leaf');
  const [showAllCatIcons, setShowAllCatIcons] = useState(false);
  const [showAllEffectIcons, setShowAllEffectIcons] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatSingular, setEditCatSingular] = useState('');
  const [editCatAccent, setEditCatAccent] = useState<string>(EFFECT_COLORS[4]);
  const [editCatIcon, setEditCatIcon] = useState<EffectSymbolId>('leaf');
  const [showAllEditCatIcons, setShowAllEditCatIcons] = useState(false);

  // --- Built-in Public Tunnel State ---
  const [tunnelState, setTunnelState] = useState<{
    status: 'idle' | 'downloading' | 'starting' | 'running' | 'error';
    provider: 'cloudflared' | 'localhostrun' | null;
    url: string | null;
    error: string | null;
  }>({
    status: 'idle',
    provider: null,
    url: null,
    error: null,
  });
  const [copiedTunnelUrl, setCopiedTunnelUrl] = useState(false);
  const [p2pStatus, setP2pStatus] = useState<P2PStatusSnapshot>(() =>
    gameTransport.getStatusSnapshot()
  );
  const [copiedRoomCode, setCopiedRoomCode] = useState(false);
  const [serverBridge, setServerBridge] = useState<{
    roomCode: string;
    online: boolean;
    connectedPlayers: number;
  } | null>(null);

  React.useEffect(() => {
    return gameTransport.subscribeStatus(setP2pStatus);
  }, []);

  const isLocalHost = useMemo(() => {
    if (typeof window === 'undefined') return true;
    const h = window.location.hostname;
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '::1' ||
      /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|26\.|100\.)/.test(h)
    );
  }, []);

  const isAiStudioHost = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return /\.run\.app$/i.test(window.location.hostname);
  }, []);

  React.useEffect(() => {
    if (!isOpen || tab !== 'players' || !token || p2pStatus.mode !== 'server') return;
    let active = true;
    const loadBridgeAndTunnel = async () => {
      try {
        const [bridgeRes, tunnelRes] = await Promise.all([
          gameTransport.apiFetch('/api/master/room-bridge', { headers: { Authorization: `Bearer ${token}` } }),
          gameTransport.apiFetch('/api/master/tunnel/status', { headers: { Authorization: `Bearer ${token}` } }),
        ]);
        if (bridgeRes.ok) {
          const bData = await bridgeRes.json();
          if (active && bData?.roomCode) setServerBridge(bData);
        }
        if (tunnelRes.ok) {
          const tData = await tunnelRes.json();
          if (active && tData?.status) setTunnelState(tData);
        }
      } catch {
        // ignore transient errors
      }
    };
    void loadBridgeAndTunnel();
    const timer = window.setInterval(
      loadBridgeAndTunnel,
      tunnelState.status === 'downloading' || tunnelState.status === 'starting' ? 1200 : 4500
    );
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isOpen, tab, token, tunnelState.status, p2pStatus.mode]);

  if (!isOpen) return null;

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const handleImagePick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressImageToDataUrl(file, 160);
      setter(url);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Ошибка загрузки изображения');
    } finally {
      e.target.value = '';
    }
  };

  const resetEffectForm = () => {
    setEditingEffectId(null);
    setEffName('');
    setEffDesc('');
    setEffTemplate('');
    setEffSymbol('drop');
    setEffColor(EFFECT_COLORS[0]);
    setEffImageUrl(undefined);
    setEffLevels(['', '', '', '', '']);
  };

  const startEditEffect = (eff: CustomEffectDefinition) => {
    setEditingEffectId(eff.id);
    setEffName(eff.name);
    setEffDesc(eff.shortDesc ?? '');
    setEffTemplate(eff.effectTemplate ?? '');
    setEffSymbol(eff.symbol);
    setEffColor(eff.color);
    setEffImageUrl(eff.imageUrl);
    setEffLevels([
      eff.levelDescriptions?.[0] ?? '',
      eff.levelDescriptions?.[1] ?? '',
      eff.levelDescriptions?.[2] ?? '',
      eff.levelDescriptions?.[3] ?? '',
      eff.levelDescriptions?.[4] ?? '',
    ]);
    const symIdx = EFFECT_SYMBOLS.findIndex((s) => s.id === eff.symbol);
    if (symIdx >= COMMON_EFFECT_SYMBOLS_COUNT) {
      setShowAllEffectIcons(true);
    }
    setShowCreateEffect(true);
    setShowLevelDescs(true);
  };

  const handleSaveEffect = async (e: React.FormEvent) => {
    e.preventDefault();
    const isEdit = Boolean(editingEffectId);
    const url = isEdit
      ? `/api/master/effects/${encodeURIComponent(editingEffectId!)}`
      : '/api/master/effects';
    const res = await gameTransport.apiFetch(url, {
      method: isEdit ? 'PATCH' : 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: effName,
        shortDesc: effDesc,
        effectTemplate: effTemplate,
        symbol: effSymbol,
        color: effColor,
        imageUrl: effImageUrl ?? '',
        levelDescriptions: effLevels,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || (isEdit ? 'Не удалось обновить эффект' : 'Не удалось создать эффект'));
      return;
    }
    setHexEffectId(data.effect.id);
    resetEffectForm();
    setShowCreateEffect(false);
    onToast(isEdit ? `Эффект «${data.effect.name}» обновлён` : `Эффект «${data.effect.name}» создан`);
  };

  const handleDeleteEffect = async (effectId: string) => {
    const res = await gameTransport.apiFetch(`/api/master/effects/${effectId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.ok) {
      if (hexEffectId === effectId) setHexEffectId('');
      if (editingEffectId === effectId) {
        resetEffectForm();
        setShowCreateEffect(false);
      }
      onToast('Эффект удалён');
    }
  };

  const handleSaveHex = async () => {
    if (!selectedHex) return;
    if (hexKind === 'effect' && !hexEffectId) {
      onToast('Сначала создайте и выберите эффект');
      return;
    }
    const res = await gameTransport.apiFetch('/api/master/board/hex', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        q: selectedHex.q,
        r: selectedHex.r,
        kind: hexKind,
        effectId: hexEffectId,
        solventName: hexSolventName,
        solventImageUrl: hexSolventImageUrl,
        toxicityCapacity: hexToxicityCap,
        visibleToPlayers: hexVisible,
      }),
    });
    if (!res.ok) {
      const err = await res.json();
      onToast(err?.error || 'Ошибка сохранения гексагона');
      return;
    }
    onToast(`Гекс (${selectedHex.q}, ${selectedHex.r}) обновлён`);
  };

  const handleToggleHexForPlayer = async (
    hexKey: string,
    discovered: boolean,
    opts: { playerId?: string; allPlayers?: boolean }
  ) => {
    await gameTransport.apiFetch('/api/master/board/discover', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ hexKey, discovered, ...opts }),
    });
  };

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await gameTransport.apiFetch('/api/master/players', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: newPlayerName,
        customCode: newPlayerCode || undefined,
        alchemistLevel: newPlayerLevel,
        toxicityModifier: newPlayerToxMod,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || 'Не удалось создать игрока');
      return;
    }
    setIssuedCodeBanner({ name: data.player.name, code: data.plainCode });
    setCopiedCode(false);
    setNewPlayerName('');
    setNewPlayerCode('');
    setExpandedPlayerId(data.player.id);
  };

  const handleSaveEditedPlayerCode = async (p: PlayerSummary, customCode?: string) => {
    const res = await gameTransport.apiFetch(`/api/master/players/${p.id}/reset-code`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ customCode: customCode?.trim() || undefined }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || 'Не удалось обновить код');
      return;
    }
    setIssuedCodeBanner({ name: p.name, code: data.plainCode });
    setCopiedCode(false);
    setEditingCodePlayerId(null);
    setEditingCodeValue('');
    onToast(`Код доступа для «${p.name}» обновлён`);
  };

  const handlePatchPlayer = async (
    playerId: string,
    patch: { alchemistLevel?: number; toxicityModifier?: number }
  ) => {
    await gameTransport.apiFetch(`/api/master/players/${playerId}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify(patch),
    });
  };

  const handleAdjustInventory = async (
    playerId: string,
    ingredientId: string,
    payload: { delta?: number; quantity?: number }
  ) => {
    await gameTransport.apiFetch(`/api/master/players/${playerId}/inventory`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ ingredientId, ...payload }),
    });
  };

  const handleAddBagItem = async (playerId: string) => {
    const itemName = (newBagItemNameByPlayer[playerId] ?? '').trim();
    if (!itemName) return;
    const notes = (newBagItemNotesByPlayer[playerId] ?? '').trim();
    const qty = newBagItemQtyByPlayer[playerId] ?? 1;
    const res = await gameTransport.apiFetch(`/api/master/players/${playerId}/bag-items`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: itemName, notes, quantity: qty }),
    });
    if (res.ok) {
      setNewBagItemNameByPlayer((prev) => ({ ...prev, [playerId]: '' }));
      setNewBagItemNotesByPlayer((prev) => ({ ...prev, [playerId]: '' }));
      setNewBagItemQtyByPlayer((prev) => ({ ...prev, [playerId]: 1 }));
    }
  };

  const handleAdjustBagItem = async (playerId: string, itemId: string, delta: number) => {
    await gameTransport.apiFetch(`/api/master/players/${playerId}/bag-items`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ itemId, delta }),
    });
  };

  const handleDeleteBagItem = async (playerId: string, itemId: string) => {
    await gameTransport.apiFetch(`/api/master/players/${playerId}/bag-items/${itemId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
  };

  const handleDeletePotion = async (potionId: string) => {
    const res = await gameTransport.apiFetch(`/api/master/potions/${potionId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.ok) {
      onToast('Зелье удалено');
    }
  };

  const handleDeletePlayer = async (playerId: string) => {
    const res = await gameTransport.apiFetch(`/api/master/players/${playerId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (res.ok) {
      setConfirmDeletePlayerId(null);
      onToast('Игрок удалён');
    }
  };

  const handleSavePotionToMasterBook = async (potionId: string) => {
    const res = await gameTransport.apiFetch(`/api/master/potions/${potionId}/save-to-book`, {
      method: 'POST',
      headers: authHeaders,
    });
    if (res.ok) {
      onToast('Зелье добавлено в книгу рецептов Мастера');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await gameTransport.apiFetch('/api/master/categories', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: catName.trim(),
        singularLabel: catSingular.trim() || catName.trim(),
        accent: catAccent,
        icon: catIcon,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || 'Не удалось создать тип');
      return;
    }
    setCatName('');
    setCatSingular('');
    setCatIcon('leaf');
    onToast(`Тип «${data.category.name}» добавлен`);
  };

  const handleSaveEditCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCatId) return;
    const res = await gameTransport.apiFetch(`/api/master/categories/${encodeURIComponent(editingCatId)}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({
        name: editCatName.trim(),
        singularLabel: editCatSingular.trim() || editCatName.trim(),
        accent: editCatAccent,
        icon: editCatIcon,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      onToast(data?.error || 'Не удалось обновить тип');
      return;
    }
    setEditingCatId(null);
    onToast(`Тип «${data.category.name}» обновлён`);
  };

  const handleDeleteCategory = async (catId: string) => {
    const res = await gameTransport.apiFetch(`/api/master/categories/${catId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    if (!res.ok) {
      const data = await res.json();
      onToast(data?.error || 'Нельзя удалить тип');
    }
  };

  const handleDeleteIngredient = async (id: string) => {
    await gameTransport.apiFetch(`/api/master/ingredients/${id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
  };

  const fetchBackupPayload = async (): Promise<ExportDatabasePayload | null> => {
    const res = await gameTransport.apiFetch('/api/master/backup', { headers: authHeaders });
    if (!res.ok) {
      onToast('Не удалось выгрузить базу');
      return null;
    }
    return (await res.json()) as ExportDatabasePayload;
  };

  const handleExportZip = async () => {
    const db = await fetchBackupPayload();
    if (!db) return;
    await exportFullDatabaseZip(db);
    onToast('Вся база сохранена в ZIP-архив');
  };

  const handleExportEntityJson = async (kind: ExportEntityKind) => {
    const db = await fetchBackupPayload();
    if (!db) return;
    exportEntityJsonFile(kind, db);
    onToast('JSON-файл базы выгружен');
  };

  const handleExportEntityCsv = async (kind: ExportEntityKind) => {
    const db = await fetchBackupPayload();
    if (!db) return;
    const stamp = new Date().toISOString().slice(0, 10);
    if (kind === 'ingredients') {
      downloadTextFile(buildIngredientsCsv(db.ingredients), `alchemy-ingredients-${stamp}.csv`, 'text/csv;charset=utf-8');
    } else if (kind === 'effects') {
      downloadTextFile(buildEffectsCsv(db.effectsCatalog), `alchemy-effects-${stamp}.csv`, 'text/csv;charset=utf-8');
    } else if (kind === 'recipes') {
      downloadTextFile(buildRecipesCsv(db.masterRecipeBook, db.players), `alchemy-recipes-${stamp}.csv`, 'text/csv;charset=utf-8');
    } else if (kind === 'board') {
      downloadTextFile(buildBoardCsv(db.boardHexes, db.effectsCatalog), `alchemy-board-${stamp}.csv`, 'text/csv;charset=utf-8');
    } else if (kind === 'categories') {
      downloadTextFile(buildCategoriesCsv(db.categories), `alchemy-categories-${stamp}.csv`, 'text/csv;charset=utf-8');
    } else if (kind === 'players') {
      downloadTextFile(buildPlayersCsv(db.players), `alchemy-players-${stamp}.csv`, 'text/csv;charset=utf-8');
    }
    onToast('CSV-файл выгружен');
  };

  const handleSmartImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseSmartImportFile(file);
      const res = await gameTransport.apiFetch('/api/master/import-smart', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(parsed),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data?.error || 'Не удалось импортировать файл');
        return;
      }
      const imported = (data?.imported ?? []) as string[];
      onToast(
        imported.length > 0
          ? `Импортировано: ${imported.join(', ')}`
          : 'Файл обработан'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Некорректный JSON или ZIP файл');
    } finally {
      e.target.value = '';
    }
  };

  const handleStartTunnel = async (provider: 'cloudflared' | 'localhostrun') => {
    setCopiedTunnelUrl(false);
    setTunnelState((prev) => ({
      ...prev,
      status: 'starting',
      provider,
      url: null,
      error: null,
    }));
    try {
      const res = await gameTransport.apiFetch('/api/master/tunnel/start', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) {
        onToast(data?.error || 'Не удалось запустить публичный доступ');
        return;
      }
      setTunnelState(data);
    } catch {
      onToast('Ошибка сети при запуске туннеля');
    }
  };

  const handleStopTunnel = async () => {
    try {
      const res = await gameTransport.apiFetch('/api/master/tunnel/stop', {
        method: 'POST',
        headers: authHeaders,
      });
      if (res.ok) {
        const data = await res.json();
        setTunnelState(data);
        onToast('Публичный доступ отключён');
      }
    } catch {
      onToast('Не удалось остановить туннель');
    }
  };

  return (
    <div className="fixed inset-y-0 right-0 z-40 flex h-[100dvh] max-h-[100dvh] w-full max-w-[520px] flex-col border-l border-[#473723] bg-[#17130F] shadow-2xl">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#34281A] px-5 py-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#F7EEDB]">Панель Мастера</h2>
          <p className="text-xs text-[#9E8F79]">Игроки, эффекты, карта и книга рецептов</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await downloadStandaloneAppHtml();
              onToast('Автономный файл «Алхимический тигель D&D.html» скачан');
            }}
            title="Скачать автономный файл приложения"
            className="flex items-center gap-1.5 rounded-lg border border-[#3E3020] bg-[#1C1611] px-2.5 py-1.5 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441] hover:text-[#F5E6C4]"
          >
            <FileCode2 className="h-3.5 w-3.5 text-[#D9A441]" />
            Файл
          </button>
          <button
            type="button"
            onClick={onOpenRecipeBook}
            className="flex items-center gap-1.5 rounded-lg border border-[#D9A441]/50 bg-[#231B12] px-2.5 py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Книга
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть панель Мастера"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#3E3020] text-[#A69780] hover:border-[#D9A441] hover:text-[#F7EEDB]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="grid shrink-0 grid-cols-4 gap-1 border-b border-[#34281A] bg-[#120F0B] p-1.5 text-xs">
        <button
          type="button"
          onClick={() => setTab('players')}
          className={`flex items-center justify-center gap-1 rounded-md py-2 font-medium transition-colors ${
            tab === 'players' ? 'bg-[#2A2116] text-[#F5E6C4]' : 'text-[#9E8F79] hover:text-[#F0E6D2]'
          }`}
        >
          <Users className="h-3.5 w-3.5" />
          Игроки
        </button>
        <button
          type="button"
          onClick={() => setTab('potions')}
          className={`flex items-center justify-center gap-1 rounded-md py-2 font-medium transition-colors ${
            tab === 'potions' ? 'bg-[#2A2116] text-[#F5E6C4]' : 'text-[#9E8F79] hover:text-[#F0E6D2]'
          }`}
        >
          <FlaskConical className="h-3.5 w-3.5" />
          Зелья ({potions.filter((p) => p.playerId !== 'master' && !p.applied).reduce((s, p) => s + (p.quantity ?? 1), 0)})
        </button>
        <button
          type="button"
          onClick={() => setTab('hex')}
          className={`flex items-center justify-center gap-1 rounded-md py-2 font-medium transition-colors ${
            tab === 'hex' ? 'bg-[#2A2116] text-[#F5E6C4]' : 'text-[#9E8F79] hover:text-[#F0E6D2]'
          }`}
        >
          Гекс
        </button>
        <button
          type="button"
          onClick={() => setTab('ingredients')}
          className={`flex items-center justify-center gap-1 rounded-md py-2 font-medium transition-colors ${
            tab === 'ingredients'
              ? 'bg-[#2A2116] text-[#F5E6C4]'
              : 'text-[#9E8F79] hover:text-[#F0E6D2]'
          }`}
        >
          <PlusCircle className="h-3.5 w-3.5" />
          Реагент
        </button>
      </div>

      {/* Content */}
      <div className="alchemy-scroll min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-5 pb-8">
        {tab === 'players' && (
          <div className="space-y-5">
            {issuedCodeBanner && (
              <div className="rounded-lg border border-[#D9A441]/50 bg-[#231B11] p-3.5">
                <div className="text-xs font-medium text-[#D9A441]">
                  {(p2pStatus.mode === 'p2p-host' ? p2pStatus.roomCode : serverBridge?.roomCode)
                    ? `Данные для входа игрока «${issuedCodeBanner.name}»:`
                    : `Код доступа для «${issuedCodeBanner.name}»:`}
                </div>
                {(p2pStatus.mode === 'p2p-host' ? p2pStatus.roomCode : serverBridge?.roomCode) && (
                  <div className="mt-1 text-[11px] text-[#C5B59B]">
                    Код сервера:{' '}
                    <strong className="font-mono-nums text-[#F7EEDB]">
                      {p2pStatus.mode === 'p2p-host' ? p2pStatus.roomCode : serverBridge?.roomCode}
                    </strong>
                  </div>
                )}
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <code className="font-mono-nums text-base font-bold tracking-wider text-[#F7EEDB]">
                    {issuedCodeBanner.code}
                  </code>
                  <button
                    type="button"
                    onClick={() => {
                      const activeRoom =
                        p2pStatus.mode === 'p2p-host'
                          ? p2pStatus.roomCode
                          : serverBridge?.roomCode || '';
                      const payload = activeRoom
                        ? `Алхимический тигель D&D\nКод сервера: ${activeRoom}\nКод игрока: ${issuedCodeBanner.code}`
                        : issuedCodeBanner.code;
                      navigator.clipboard?.writeText(payload);
                      setCopiedCode(true);
                      onToast(
                        activeRoom
                          ? 'Код сервера и код игрока скопированы'
                          : 'Код скопирован'
                      );
                    }}
                    className="flex items-center gap-1 rounded border border-[#D9A441]/50 bg-[#2F2417] px-2.5 py-1 text-xs font-medium text-[#F5E6C4]"
                  >
                    {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedCode
                      ? 'Скопировано'
                      : (p2pStatus.mode === 'p2p-host' ? p2pStatus.roomCode : serverBridge?.roomCode)
                      ? 'Скопировать сервер + код'
                      : 'Копировать'}
                  </button>
                </div>
              </div>
            )}

            {/* Zero-Dependency P2P Host Room Card OR Node Server Public Access Card */}
            {p2pStatus.mode === 'p2p-host' ? (
              <div className="space-y-2.5 rounded-lg border border-[#D9A441]/45 bg-[#19140E] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F7EEDB]">
                    <Radio className="h-4 w-4 text-[#D9A441]" />
                    Ваш сервер
                  </div>
                  <span
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
                      p2pStatus.status === 'online'
                        ? 'bg-[#14291A] text-[#4ADE80]'
                        : p2pStatus.status === 'error'
                        ? 'bg-[#2A1517] text-[#FBB6BE]'
                        : 'bg-[#261E12] text-[#EBB956]'
                    }`}
                  >
                    {p2pStatus.status === 'online'
                      ? `Онлайн · Игроков: ${p2pStatus.connectedPlayers}`
                      : p2pStatus.status === 'connecting'
                      ? 'Подключение...'
                      : 'Ошибка связи'}
                  </span>
                </div>

                <div className="flex items-start gap-2 text-[11px] leading-relaxed text-[#A69780]">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
                  <span>
                    База хранится у вас, а резервный снимок комнаты шифруется ключом сервера — игроки смогут входить по ссылке или <strong className="text-[#E6D9C2]">Коду сервера</strong> + <strong className="text-[#E6D9C2]">Коду игрока</strong>, даже когда вас нет в сети.
                  </span>
                </div>

                {p2pStatus.error && (
                  <div className="rounded border border-[#C94A5A]/50 bg-[#261416] px-2.5 py-2 text-[11px] text-[#FBB6BE]">
                    {p2pStatus.error}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 rounded-md border border-[#382B1D] bg-[#0F0C09] px-3 py-2">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#8E7F69]">
                      Код вашего сервера
                    </div>
                    <code className="font-mono-nums text-lg font-bold tracking-widest text-[#F5E6C4]">
                      {p2pStatus.roomCode}
                    </code>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(p2pStatus.roomCode);
                        setCopiedRoomCode(true);
                        window.setTimeout(() => setCopiedRoomCode(false), 1800);
                        onToast(`Код сервера ${p2pStatus.roomCode} скопирован`);
                      }}
                      className="flex items-center gap-1 rounded bg-[#D9A441] px-2.5 py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                    >
                      {copiedRoomCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedRoomCode ? 'Скопировано' : 'Копировать'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = gameTransport.regenerateHostRoomCode();
                        onToast(`Новый код сервера: ${next}`);
                      }}
                      title="Сгенерировать новый код сервера"
                      className="flex h-8 w-8 items-center justify-center rounded border border-[#3E3020] bg-[#1C1611] text-[#A69780] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const shareUrl =
                        window.location.protocol === 'file:'
                          ? `?server=${encodeURIComponent(p2pStatus.roomCode)}`
                          : `${window.location.origin}${window.location.pathname}?server=${encodeURIComponent(p2pStatus.roomCode)}`;
                      navigator.clipboard?.writeText(shareUrl);
                      onToast('Ссылка для игроков скопирована');
                    }}
                    className="flex items-center justify-center gap-1.5 rounded border border-[#D9A441]/55 bg-[#231B12] py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Ссылка для игроков
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await downloadStandaloneAppHtml();
                      onToast('Файл приложения скачан');
                    }}
                    className="flex items-center justify-center gap-1.5 rounded border border-[#3E3020] bg-[#14100C] py-1.5 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#D9A441]" />
                    Скачать .html
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {serverBridge && (
                  <div className="space-y-2.5 rounded-lg border border-[#D9A441]/45 bg-[#19140E] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#F7EEDB]">
                        <Radio className="h-4 w-4 text-[#D9A441]" />
                        Код вашего сервера
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
                          serverBridge.online
                            ? 'bg-[#14291A] text-[#4ADE80]'
                            : 'bg-[#261E12] text-[#EBB956]'
                        }`}
                      >
                        {serverBridge.online
                          ? `Онлайн · Игроков: ${serverBridge.connectedPlayers}`
                          : 'Подключение...'}
                      </span>
                    </div>

                    <div className="text-[11px] leading-relaxed text-[#A69780]">
                      Игроки могут открывать сайт на телефоне или ПК (даже через 4G и VPN) и заходить по <strong className="text-[#E6D9C2]">Коду сервера</strong> и своему <strong className="text-[#E6D9C2]">Коду игрока</strong> без настройки портов.
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-md border border-[#382B1D] bg-[#0F0C09] px-3 py-2">
                      <div>
                        <div className="text-[10px] uppercase tracking-wider text-[#8E7F69]">
                          Код сервера для игроков
                        </div>
                        <code className="font-mono-nums text-lg font-bold tracking-widest text-[#F5E6C4]">
                          {serverBridge.roomCode}
                        </code>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(serverBridge.roomCode);
                            setCopiedRoomCode(true);
                            window.setTimeout(() => setCopiedRoomCode(false), 1800);
                            onToast(`Код сервера ${serverBridge.roomCode} скопирован`);
                          }}
                          className="flex items-center gap-1 rounded bg-[#D9A441] px-2.5 py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                        >
                          {copiedRoomCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedRoomCode ? 'Скопировано' : 'Копировать'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await gameTransport.apiFetch('/api/master/room-bridge/regenerate', {
                              method: 'POST',
                              headers: authHeaders,
                            });
                            if (res.ok) {
                              const data = await res.json();
                              setServerBridge((prev) =>
                                prev ? { ...prev, roomCode: data.roomCode, online: data.online } : prev
                              );
                              onToast(`Новый код сервера: ${data.roomCode}`);
                            }
                          }}
                          title="Сгенерировать новый код сервера"
                          className="flex h-8 w-8 items-center justify-center rounded border border-[#3E3020] bg-[#1C1611] text-[#A69780] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const shareUrl =
                          window.location.protocol === 'file:'
                            ? `?server=${encodeURIComponent(serverBridge.roomCode)}`
                            : `${window.location.origin}${window.location.pathname}?server=${encodeURIComponent(serverBridge.roomCode)}`;
                        navigator.clipboard?.writeText(shareUrl);
                        onToast('Ссылка для игроков скопирована');
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded border border-[#D9A441]/55 bg-[#231B12] py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Ссылка для игроков
                    </button>
                  </div>
                )}

              <div className="space-y-2.5 rounded-lg border border-[#D9A441]/35 bg-[#19140E] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#F7EEDB]">
                    <Globe className="h-4 w-4 text-[#D9A441]" />
                    Публичный сервер
                  </div>
                  {tunnelState.status === 'running' && (
                    <span className="inline-flex items-center gap-1 rounded bg-[#14291A] px-2 py-0.5 text-[10px] font-semibold text-[#4ADE80]">
                      Онлайн
                    </span>
                  )}
                </div>

                <div className="flex items-start gap-2 text-[11px] leading-relaxed text-[#A69780]">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#4ADE80]" />
                  <span>
                    Все данные, база и коды хранятся только у вас на сервере. При желании можно также открыть прямую веб-ссылку на сервер.
                  </span>
                </div>

              {isAiStudioHost ? (
                <div className="rounded border border-[#382B1D] bg-[#120E0B] p-2.5 text-[11px] leading-relaxed text-[#C5B59B]">
                  Сейчас открыто превью в AI Studio. Чтобы не зависеть от него, скачайте базу ниже, запустите проект у себя на ПК через <code className="text-[#F5E6C4]">start-windows.bat</code>, откройте <code className="text-[#F5E6C4]">localhost:3000</code> и нажмите кнопку открытия ссылки здесь.
                </div>
              ) : !isLocalHost && tunnelState.status !== 'running' ? (
                <div className="space-y-2 rounded border border-[#322619] bg-[#120E0B] p-2.5">
                  <div className="text-[11px] text-[#9E8F79]">Текущий адрес сервера для игроков:</div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 truncate rounded bg-[#0B0907] px-2 py-1 text-[11px] text-[#F5E6C4]">
                      {window.location.origin}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(window.location.origin);
                        onToast('Ссылка для игроков скопирована');
                      }}
                      className="rounded border border-[#D9A441]/50 bg-[#231B12] px-2.5 py-1 text-[11px] font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                    >
                      Копировать
                    </button>
                  </div>
                </div>
              ) : tunnelState.status === 'running' && tunnelState.url ? (
                <div className="space-y-2 rounded border border-[#2F5238] bg-[#101A12] p-2.5">
                  <div className="text-[11px] font-medium text-[#86EFAC]">
                    Отправьте эту ссылку игрокам:
                  </div>
                  <code className="block w-full truncate rounded border border-[#253D2B] bg-[#0B110C] px-2.5 py-1.5 text-xs font-semibold text-[#F7EEDB]">
                    {tunnelState.url}
                  </code>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(tunnelState.url!);
                        setCopiedTunnelUrl(true);
                        window.setTimeout(() => setCopiedTunnelUrl(false), 2000);
                        onToast('Интернет-ссылка скопирована');
                      }}
                      className="flex flex-1 items-center justify-center gap-1 rounded bg-[#D9A441] px-2.5 py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                    >
                      {copiedTunnelUrl ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedTunnelUrl ? 'Скопировано' : 'Копировать ссылку'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        downloadLauncherHtml(tunnelState.url!);
                        onToast('Скачан ярлык с вашим адресом для игроков');
                      }}
                      className="flex items-center gap-1 rounded border border-[#D9A441]/50 bg-[#1E1911] px-2.5 py-1.5 text-xs font-medium text-[#F5E6C4] hover:border-[#D9A441]"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-[#D9A441]" />
                      Ярлык игрокам
                    </button>
                    <button
                      type="button"
                      onClick={handleStopTunnel}
                      title="Закрыть публичный доступ"
                      className="flex items-center gap-1 rounded border border-[#5B2E32] bg-[#241315] px-2.5 py-1.5 text-xs font-medium text-[#FBB6BE] hover:bg-[#3A1B1E]"
                    >
                      <Power className="h-3.5 w-3.5" />
                      Стоп
                    </button>
                  </div>
                </div>
              ) : tunnelState.status === 'downloading' || tunnelState.status === 'starting' ? (
                <div className="flex items-center justify-between gap-2 rounded border border-[#382B1D] bg-[#120E0B] px-3 py-2.5 text-xs text-[#F5E6C4]">
                  <div className="flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin text-[#D9A441]" />
                    <span>
                      {tunnelState.status === 'downloading'
                        ? 'Скачивание клиента Cloudflare...'
                        : 'Открытие интернет-ссылки на ваш ПК...'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleStopTunnel}
                    className="text-[11px] text-[#9E8F79] hover:text-white"
                  >
                    Отмена
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {tunnelState.status === 'error' && tunnelState.error && (
                    <div className="rounded border border-[#C94A5A]/50 bg-[#261416] px-2.5 py-2 text-[11px] text-[#FBB6BE]">
                      {tunnelState.error}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => handleStartTunnel('cloudflared')}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[#D9A441] px-3 py-2 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Открыть интернет-ссылку
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartTunnel('localhostrun')}
                      title="Резервный туннель через встроенный SSH"
                      className="rounded-md border border-[#3E3020] bg-[#120E0B] px-2.5 py-2 text-[11px] font-medium text-[#C5B59B] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                    >
                      Резерв SSH
                    </button>
                  </div>
                </div>
              )}
              </div>
              </div>
            )}

            {/* Add Player Form */}
            <form
              onSubmit={handleCreatePlayer}
              className="space-y-3 rounded-lg border border-[#382B1D] bg-[#1C1611] p-3.5"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-[#F7EEDB]">
                <UserPlus className="h-4 w-4 text-[#D9A441]" />
                Зарегистрировать игрока
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newPlayerName}
                  onChange={(e) => setNewPlayerName(e.target.value)}
                  placeholder="Имя персонажа"
                  required
                  className="rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                />
                <div className="relative">
                  <input
                    type={showNewPlayerCode ? 'text' : 'password'}
                    value={newPlayerCode}
                    onChange={(e) => setNewPlayerCode(e.target.value)}
                    placeholder="Код или авто"
                    className="w-full rounded border border-[#3E3020] bg-[#0F0C09] py-1.5 pr-7 pl-2.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPlayerCode((v) => !v)}
                    aria-label="Показать или скрыть код"
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[#9E8F79] hover:text-[#F7EEDB]"
                  >
                    {showNewPlayerCode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="flex items-center justify-between rounded border border-[#382B1D] bg-[#120E0B] px-2.5 py-1.5 text-[#A69780]">
                  <span>Уровень (1–5)</span>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={newPlayerLevel}
                    onChange={(e) => setNewPlayerLevel(Number(e.target.value))}
                    className="font-mono-nums w-10 bg-transparent text-right font-semibold text-[#F7EEDB] focus:outline-none"
                  />
                </label>
                <label className="flex items-center justify-between rounded border border-[#382B1D] bg-[#120E0B] px-2.5 py-1.5 text-[#A69780]">
                  <span>Мод. яда</span>
                  <input
                    type="number"
                    min={-10}
                    max={20}
                    value={newPlayerToxMod}
                    onChange={(e) => setNewPlayerToxMod(Number(e.target.value))}
                    className="font-mono-nums w-12 bg-transparent text-right font-semibold text-[#A3E635] focus:outline-none"
                  />
                </label>
              </div>
              <button
                type="submit"
                className="w-full rounded-md bg-[#D9A441] py-2 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                Создать игрока и выдать код
              </button>
            </form>

            {/* Players List */}
            <div className="space-y-3">
              {players.length === 0 ? (
                <p className="text-xs text-[#9E8F79]">
                  Игроков пока нет. Зарегистрируйте первого игрока выше.
                </p>
              ) : (
                players.map((p) => {
                  const isExpanded = expandedPlayerId === p.id;
                  const codeVisible = Boolean(revealedPlayerCodes[p.id]);
                  const isEditingCode = editingCodePlayerId === p.id;
                  const searchQ = (invSearchByPlayer[p.id] ?? '').trim().toLowerCase();
                  const selectedCat = invCatByPlayer[p.id] ?? 'all';

                  const ownedItems = ingredients.filter((ing) => (p.inventory[ing.id] ?? 0) > 0);
                  const totalOwnedIngredientsQty = ownedItems.reduce(
                    (sum, ing) => sum + (p.inventory[ing.id] ?? 0),
                    0
                  );
                  const playerPotions = potions.filter((pot) => pot.playerId === p.id);
                  const totalPlayerPotionsQty = playerPotions.reduce(
                    (sum, pot) => sum + (pot.quantity ?? 1),
                    0
                  );
                  const totalBagItemsQty = p.bagItems.reduce((sum, bi) => sum + bi.quantity, 0);

                  const catalogMatches = ingredients.filter((ing) => {
                    if (selectedCat !== 'all' && ing.category !== selectedCat) return false;
                    if (!searchQ) return true;
                    return (
                      ing.name.toLowerCase().includes(searchQ) ||
                      ing.categoryLabel.toLowerCase().includes(searchQ) ||
                      ing.description.toLowerCase().includes(searchQ)
                    );
                  });

                  return (
                    <div
                      key={p.id}
                      className="rounded-lg border border-[#382B1D] bg-[#1C1611] p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-[#F7EEDB]">{p.name}</div>
                          <div className="font-mono-nums mt-0.5 text-[11px] text-[#A69780]">
                            Уровень {p.alchemistLevel} · Мод. яда{' '}
                            {p.toxicityModifier >= 0 ? `+${p.toxicityModifier}` : p.toxicityModifier}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onImpersonate(p.id)}
                            title="Зайти за этого игрока"
                            className="flex items-center gap-1 rounded border border-[#D9A441]/50 bg-[#251D12] px-2.5 py-1.5 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                          >
                            <LogIn className="h-3.5 w-3.5" />
                            Войти
                          </button>

                          {confirmDeletePlayerId === p.id ? (
                            <div className="flex items-center gap-1 rounded border border-[#C94A5A]/60 bg-[#2A1517] px-1.5 py-1 text-[11px]">
                              <button
                                type="button"
                                onClick={() => handleDeletePlayer(p.id)}
                                className="font-semibold text-[#FBB6BE] hover:underline"
                              >
                                Удалить
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeletePlayerId(null)}
                                className="text-[#9E8F79] hover:text-white"
                              >
                                Отм.
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeletePlayerId(p.id)}
                              title="Удалить игрока"
                              className="flex h-8 w-8 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Access Code View & Edit Row */}
                      <div className="mt-2.5 rounded border border-[#322619] bg-[#120E0B] px-2.5 py-2 text-xs">
                        {isEditingCode ? (
                          <div className="flex items-center gap-1.5">
                            <div className="relative flex-1">
                              <input
                                type={showEditCodeText ? 'text' : 'password'}
                                value={editingCodeValue}
                                onChange={(e) => setEditingCodeValue(e.target.value)}
                                placeholder="Новый код или авто"
                                className="w-full rounded border border-[#D9A441]/55 bg-[#0E0B09] py-1 pr-7 pl-2 text-xs text-[#F7EEDB] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setShowEditCodeText((v) => !v)}
                                className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[#9E8F79]"
                              >
                                {showEditCodeText ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSaveEditedPlayerCode(p, editingCodeValue)}
                              className="rounded bg-[#D9A441] px-2.5 py-1 text-[11px] font-semibold text-[#14100B]"
                            >
                              Сохр.
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCodePlayerId(null)}
                              className="rounded border border-[#3E3020] px-2 py-1 text-[11px] text-[#9E8F79]"
                            >
                              Отм.
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#D9A441]" />
                              <span className="text-[#9E8F79]">Код:</span>
                              <code className="font-mono-nums truncate font-semibold text-[#F5E6C4]">
                                {codeVisible ? p.accessCode || 'Не сохранён' : '••••••••'}
                              </code>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealedPlayerCodes((prev) => ({
                                    ...prev,
                                    [p.id]: !prev[p.id],
                                  }))
                                }
                                title={codeVisible ? 'Скрыть код' : 'Показать код'}
                                className="rounded p-1 text-[#A69780] hover:bg-[#241C14] hover:text-[#F7EEDB]"
                              >
                                {codeVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                              {p.accessCode && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const payload =
                                      p2pStatus.mode === 'p2p-host'
                                        ? `Алхимический тигель D&D\nКод сервера: ${p2pStatus.roomCode}\nКод игрока: ${p.accessCode}`
                                        : p.accessCode || '';
                                    navigator.clipboard?.writeText(payload);
                                    onToast(
                                      p2pStatus.mode === 'p2p-host'
                                        ? 'Код сервера и код игрока скопированы'
                                        : 'Код скопирован'
                                    );
                                  }}
                                  title={
                                    p2pStatus.mode === 'p2p-host'
                                      ? 'Копировать код сервера + код игрока'
                                      : 'Копировать код'
                                  }
                                  className="rounded p-1 text-[#A69780] hover:bg-[#241C14] hover:text-[#F7EEDB]"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCodePlayerId(p.id);
                                  setEditingCodeValue(p.accessCode || '');
                                }}
                                title="Редактировать код доступа"
                                className="rounded p-1 text-[#A69780] hover:bg-[#241C14] hover:text-[#D9A441]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Level & Toxicity Modifier Controls */}
                      <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
                        <div className="flex items-center justify-between rounded border border-[#322619] bg-[#120E0B] px-2.5 py-1.5">
                          <span className="text-[#9E8F79]">Уровень</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchPlayer(p.id, {
                                  alchemistLevel: Math.max(1, p.alchemistLevel - 1),
                                })
                              }
                              className="rounded p-0.5 text-[#A69780] hover:bg-[#271F16] hover:text-white"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="font-mono-nums font-bold text-[#F7EEDB]">
                              {p.alchemistLevel}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchPlayer(p.id, {
                                  alchemistLevel: Math.min(5, p.alchemistLevel + 1),
                                })
                              }
                              className="rounded p-0.5 text-[#A69780] hover:bg-[#271F16] hover:text-white"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between rounded border border-[#322619] bg-[#120E0B] px-2.5 py-1.5">
                          <span className="text-[#9E8F79]">Мод. яда</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchPlayer(p.id, {
                                  toxicityModifier: p.toxicityModifier - 1,
                                })
                              }
                              className="rounded p-0.5 text-[#A69780] hover:bg-[#271F16] hover:text-white"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="font-mono-nums font-bold text-[#A3E635]">
                              {p.toxicityModifier >= 0 ? `+${p.toxicityModifier}` : p.toxicityModifier}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handlePatchPlayer(p.id, {
                                  toxicityModifier: p.toxicityModifier + 1,
                                })
                              }
                              className="rounded p-0.5 text-[#A69780] hover:bg-[#271F16] hover:text-white"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Backpack toggle */}
                      <button
                        type="button"
                        onClick={() => setExpandedPlayerId(isExpanded ? null : p.id)}
                        className="mt-2.5 w-full rounded border border-[#382B1D] bg-[#120E0B] py-1.5 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441]/55"
                      >
                        {isExpanded
                          ? 'Скрыть рюкзак игрока'
                          : `Рюкзак: ${totalOwnedIngredientsQty} реаг. · ${totalPlayerPotionsQty} зел. · ${totalBagItemsQty} предм.`}
                      </button>

                      {isExpanded && (
                        <div className="mt-2.5 space-y-3 rounded-lg border border-[#322619] bg-[#120E0B] p-3">
                          {/* 1. Quick-access Owned Ingredients */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#9E8F79]">
                              <span>
                                Ингредиенты в рюкзаке ({ownedItems.length} вид. · {totalOwnedIngredientsQty} шт.):
                              </span>
                            </div>
                            {ownedItems.length === 0 ? (
                              <p className="text-[11px] text-[#6B5E4C]">
                                Ингредиенты ещё не выданы.
                              </p>
                            ) : (
                              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                                {ownedItems.map((ing) => {
                                  const qty = p.inventory[ing.id] ?? 0;
                                  const catColor = getCategoryStyle(ing.category, categories).accent;
                                  return (
                                    <div
                                      key={ing.id}
                                      className="flex items-center justify-between gap-2 rounded border border-[#302518] bg-[#16120E] px-2.5 py-1.5 text-xs"
                                    >
                                      <div className="min-w-0">
                                        <div className="truncate font-medium" style={{ color: catColor }}>
                                          {ing.name}
                                        </div>
                                        <div className="text-[10px] text-[#7D6E59]">
                                          {ing.categoryLabel} · Яд {ing.toxicity}
                                        </div>
                                      </div>
                                      <div className="flex shrink-0 items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => handleAdjustInventory(p.id, ing.id, { delta: -1 })}
                                          className="flex h-6 w-6 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:text-white"
                                        >
                                          −
                                        </button>
                                        <span className="font-mono-nums w-7 text-center font-bold text-[#F7EEDB]">
                                          {qty}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleAdjustInventory(p.id, ing.id, { delta: 1 })}
                                          className="flex h-6 w-6 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:text-white"
                                        >
                                          +
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleAdjustInventory(p.id, ing.id, { delta: 5 })}
                                          className="rounded border border-[#3E3020] px-1.5 py-0.5 text-[11px] text-[#D9A441] hover:border-[#D9A441]"
                                        >
                                          +5
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleAdjustInventory(p.id, ing.id, { quantity: 0 })}
                                          title="Убрать из рюкзака"
                                          className="flex h-6 w-6 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* 2. Player Brewed Potions (quick access) */}
                          {playerPotions.length > 0 && (
                            <div className="space-y-1.5 border-t border-[#2A2015] pt-2.5">
                              <div className="text-[11px] font-medium text-[#9E8F79]">
                                Зелья игрока ({totalPlayerPotionsQty} шт.):
                              </div>
                              <div className="space-y-1">
                                {playerPotions.map((pot) => {
                                  const q = Math.max(1, pot.quantity ?? 1);
                                  return (
                                    <div
                                      key={pot.id}
                                      className="flex items-center justify-between gap-2 rounded border border-[#302518] bg-[#16120E] px-2.5 py-1 text-xs"
                                    >
                                      <div className="min-w-0 truncate">
                                        <span className="text-[#D8CBB4]">{pot.title}</span>
                                        {q > 1 && (
                                          <span className="font-mono-nums ml-1.5 font-bold text-[#D9A441]">
                                            ×{q}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex shrink-0 items-center gap-2">
                                        <span
                                          className={`text-[10px] ${
                                            pot.applied ? 'text-[#4ADE80]' : 'text-[#EBB956]'
                                          }`}
                                        >
                                          {pot.applied ? 'Раскрыто' : 'Скрыто'}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleDeletePotion(pot.id)}
                                          title="Удалить зелье из рюкзака"
                                          className="text-[#A69780] hover:text-[#FBB6BE]"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          {/* 3. Arbitrary Bag Items (quick access) */}
                          <div className="space-y-1.5 border-t border-[#2A2015] pt-2.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#9E8F79]">
                              <Package className="h-3.5 w-3.5 text-[#D9A441]" />
                              Прочие предметы в рюкзаке ({totalBagItemsQty} шт.):
                            </div>
                            {p.bagItems.length > 0 && (
                              <div className="space-y-1">
                                {p.bagItems.map((bi) => (
                                  <div
                                    key={bi.id}
                                    className="flex items-center justify-between gap-2 rounded border border-[#302518] bg-[#16120E] px-2.5 py-1.5 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <div className="truncate font-medium text-[#E6D9C2]">
                                        {bi.name}
                                      </div>
                                      {bi.notes && (
                                        <div className="truncate text-[10px] text-[#8E7F69]">
                                          {bi.notes}
                                        </div>
                                      )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustBagItem(p.id, bi.id, -1)}
                                        className="flex h-5 w-5 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:text-white"
                                      >
                                        −
                                      </button>
                                      <span className="font-mono-nums w-6 text-center font-bold text-[#F7EEDB]">
                                        {bi.quantity}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustBagItem(p.id, bi.id, 1)}
                                        className="flex h-5 w-5 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:text-white"
                                      >
                                        +
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleAdjustBagItem(p.id, bi.id, 5)}
                                        className="rounded border border-[#3E3020] px-1 py-0.5 text-[10px] text-[#D9A441] hover:border-[#D9A441]"
                                      >
                                        +5
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteBagItem(p.id, bi.id)}
                                        className="flex h-5 w-5 items-center justify-center rounded border border-[#3E3020] text-[#A69780] hover:text-[#FBB6BE]"
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="space-y-1.5 pt-1">
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="text"
                                  value={newBagItemNameByPlayer[p.id] ?? ''}
                                  onChange={(e) =>
                                    setNewBagItemNameByPlayer((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      handleAddBagItem(p.id);
                                    }
                                  }}
                                  placeholder="Предмет (склянка, мешочек...)"
                                  className="flex-1 rounded border border-[#3E3020] bg-[#0B0907] px-2 py-1.5 text-xs text-[#F7EEDB]"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={999}
                                  value={newBagItemQtyByPlayer[p.id] ?? 1}
                                  onChange={(e) =>
                                    setNewBagItemQtyByPlayer((prev) => ({
                                      ...prev,
                                      [p.id]: Number(e.target.value),
                                    }))
                                  }
                                  className="font-mono-nums w-12 rounded border border-[#3E3020] bg-[#0B0907] px-1.5 py-1.5 text-center text-xs text-[#F7EEDB]"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleAddBagItem(p.id)}
                                  className="rounded bg-[#D9A441] px-2.5 py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                                >
                                  Добавить
                                </button>
                              </div>
                              <input
                                type="text"
                                value={newBagItemNotesByPlayer[p.id] ?? ''}
                                onChange={(e) =>
                                  setNewBagItemNotesByPlayer((prev) => ({
                                    ...prev,
                                    [p.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleAddBagItem(p.id);
                                  }
                                }}
                                placeholder="Заметка или свойства (необязательно)..."
                                className="w-full rounded border border-[#2E2318] bg-[#0B0907] px-2 py-1 text-[11px] text-[#D8CBB4] placeholder-[#5E5243]"
                              />
                            </div>
                          </div>

                          {/* 4. Collapsible Add-From-Catalog Picker (hidden by default) */}
                          <div className="border-t border-[#2A2015] pt-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenCatalogByPlayer((prev) => ({
                                  ...prev,
                                  [p.id]: !prev[p.id],
                                }))
                              }
                              className="flex w-full items-center justify-between rounded border border-[#3E3020] bg-[#17120D] px-2.5 py-1.5 text-xs font-medium text-[#D9A441] hover:border-[#D9A441]/60"
                            >
                              <span>
                                {openCatalogByPlayer[p.id]
                                  ? 'Скрыть каталог ингредиентов'
                                  : `Выдать ингредиент из каталога (${ingredients.length})`}
                              </span>
                              {openCatalogByPlayer[p.id] ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {openCatalogByPlayer[p.id] && (
                              <div className="mt-2 space-y-2">
                                <div className="relative">
                                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9E8F79]" />
                                  <input
                                    type="text"
                                    value={invSearchByPlayer[p.id] ?? ''}
                                    onChange={(e) =>
                                      setInvSearchByPlayer((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Фильтр по названию..."
                                    className="w-full rounded border border-[#3E3020] bg-[#0B0907] py-1.5 pr-7 pl-8 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                                  />
                                  {searchQ && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setInvSearchByPlayer((prev) => ({ ...prev, [p.id]: '' }))
                                      }
                                      className="absolute top-1/2 right-2 -translate-y-1/2 text-[#9E8F79] hover:text-white"
                                    >
                                      <X className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>

                                <div className="flex flex-wrap gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInvCatByPlayer((prev) => ({ ...prev, [p.id]: 'all' }))
                                    }
                                    className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                      selectedCat === 'all'
                                        ? 'border-[#D9A441] bg-[#2B2114] text-[#F5E6C4]'
                                        : 'border-[#2E2318] bg-[#16120D] text-[#9E8F79] hover:text-[#E6D9C2]'
                                    }`}
                                  >
                                    Все
                                  </button>
                                  {categories.map((cat) => (
                                    <button
                                      key={cat.id}
                                      type="button"
                                      onClick={() =>
                                        setInvCatByPlayer((prev) => ({ ...prev, [p.id]: cat.id }))
                                      }
                                      className={`rounded border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                                        selectedCat === cat.id
                                          ? 'border-[#D9A441] bg-[#2B2114] text-[#F5E6C4]'
                                          : 'border-[#2E2318] bg-[#16120D] text-[#9E8F79] hover:text-[#E6D9C2]'
                                      }`}
                                    >
                                      {cat.name}
                                    </button>
                                  ))}
                                </div>

                                <div className="max-h-48 space-y-1 overflow-y-auto rounded border border-[#2C2217] bg-[#0D0A08] p-1.5">
                                  {catalogMatches.length === 0 ? (
                                    <div className="px-2 py-2 text-center text-[11px] text-[#7D6E59]">
                                      Подходящих ингредиентов не найдено.
                                    </div>
                                  ) : (
                                    catalogMatches.map((ing) => {
                                      const ownedQty = p.inventory[ing.id] ?? 0;
                                      return (
                                        <div
                                          key={ing.id}
                                          className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-[#1C1610]"
                                        >
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-1.5">
                                              <span
                                                className="truncate font-medium"
                                                style={{
                                                  color: getCategoryStyle(ing.category, categories).accent,
                                                }}
                                              >
                                                {ing.name}
                                              </span>
                                              {ownedQty > 0 && (
                                                <span className="font-mono-nums shrink-0 text-[10px] font-semibold text-[#A69780]">
                                                  (есть {ownedQty})
                                                </span>
                                              )}
                                            </div>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-1">
                                            {ownedQty > 0 && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleAdjustInventory(p.id, ing.id, { delta: -1 })
                                                }
                                                className="rounded border border-[#3E3020] px-1.5 py-0.5 text-[11px] text-[#A69780] hover:border-[#C94A5A] hover:text-[#FBB6BE]"
                                              >
                                                −1
                                              </button>
                                            )}
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleAdjustInventory(p.id, ing.id, { delta: 1 })
                                              }
                                              className="rounded border border-[#D9A441]/50 px-1.5 py-0.5 text-[11px] font-semibold text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                                            >
                                              +1
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleAdjustInventory(p.id, ing.id, { delta: 5 })
                                              }
                                              className="rounded border border-[#D9A441]/40 px-1.5 py-0.5 text-[11px] font-semibold text-[#D9A441] hover:bg-[#D9A441] hover:text-[#14100B]"
                                            >
                                              +5
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleAdjustInventory(p.id, ing.id, { delta: 10 })
                                              }
                                              className="rounded border border-[#3E3020] px-1.5 py-0.5 text-[11px] font-medium text-[#C5B59B] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                                            >
                                              +10
                                            </button>
                                          </div>
                                        </div>
                                      );
                                    })
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Exports (ZIP / JSON / CSV) & Smart Import */}
            <div className="space-y-3 rounded-lg border border-[#382B1D] bg-[#14100C] p-3.5">
              <div className="text-xs font-semibold text-[#F7EEDB]">
                Экспорт и умный импорт базы
              </div>
              <p className="text-[11px] leading-relaxed text-[#9E8F79]">
                Скачайте всю базу одним ZIP-архивом (JSON + CSV) или выгрузите нужный раздел отдельно. При импорте JSON/ZIP система сама определит тип данных.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleExportZip}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded border border-[#D9A441]/55 bg-[#231B12] px-3 py-1.5 text-xs font-semibold text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                >
                  <Archive className="h-3.5 w-3.5" />
                  Скачать всю базу (ZIP)
                </button>
                <label className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded border border-[#3E3020] bg-[#1C1611] px-3 py-1.5 text-xs font-medium text-[#D8CBB4] hover:border-[#D9A441]">
                  <Upload className="h-3.5 w-3.5 text-[#D9A441]" />
                  <span>Импорт JSON / ZIP</span>
                  <input
                    type="file"
                    accept="application/json,.json,application/zip,.zip"
                    onChange={handleSmartImport}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="space-y-1.5 border-t border-[#2A2016] pt-2.5">
                <div className="flex items-center gap-1 text-[11px] font-medium text-[#A69780]">
                  <Download className="h-3 w-3 text-[#D9A441]" />
                  Отдельно в JSON:
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  {(
                    [
                      ['ingredients', 'Ингредиенты'],
                      ['effects', 'Эффекты'],
                      ['recipes', 'Рецепты'],
                      ['board', 'Карта'],
                      ['categories', 'Категории'],
                      ['players', 'Игроки'],
                    ] as Array<[ExportEntityKind, string]>
                  ).map(([kind, label]) => (
                    <button
                      key={`json-${kind}`}
                      type="button"
                      onClick={() => handleExportEntityJson(kind)}
                      className="rounded border border-[#382B1D] bg-[#1B1611] px-2 py-1 text-center text-[#D8CBB4] hover:border-[#D9A441] hover:text-[#F5E6C4]"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 border-t border-[#2A2016] pt-2.5">
                <div className="flex items-center gap-1 text-[11px] font-medium text-[#A69780]">
                  <FileSpreadsheet className="h-3 w-3 text-[#4ADE80]" />
                  Таблицы CSV:
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  {(
                    [
                      ['ingredients', 'Ингредиенты'],
                      ['effects', 'Эффекты'],
                      ['recipes', 'Рецепты'],
                      ['board', 'Карта'],
                      ['categories', 'Категории'],
                      ['players', 'Игроки'],
                    ] as Array<[ExportEntityKind, string]>
                  ).map(([kind, label]) => (
                    <button
                      key={`csv-${kind}`}
                      type="button"
                      onClick={() => handleExportEntityCsv(kind)}
                      className="rounded border border-[#382B1D] bg-[#1B1611] px-2 py-1 text-center text-[#D8CBB4] hover:border-[#4ADE80]/60 hover:text-[#BBF7D0]"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'potions' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#382B1D] bg-[#1C1611] px-3.5 py-2.5 text-xs">
              <button
                type="button"
                onClick={() => setShowPotionEffectDetails((v) => !v)}
                className="flex items-center gap-1.5 text-[#D8CBB4] hover:text-[#F5E6C4]"
              >
                {showPotionEffectDetails ? (
                  <EyeOff className="h-3.5 w-3.5 text-[#D9A441]" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-[#D9A441]" />
                )}
                {showPotionEffectDetails ? 'Скрыть описания' : 'Показать описания'}
              </button>
              <button
                type="button"
                onClick={onOpenRecipeBook}
                className="flex items-center gap-1 font-semibold text-[#D9A441] hover:underline"
              >
                <BookOpen className="h-3.5 w-3.5" />
                Открыть гримуар
              </button>
            </div>

            {potions.filter((p) => p.playerId !== 'master').length === 0 ? (
              <p className="text-xs text-[#9E8F79]">
                Игроки ещё не сварили ни одного зелья.
              </p>
            ) : (
              potions
                .filter((p) => p.playerId !== 'master')
                .map((pot) => (
                <div
                  key={pot.id}
                  className="rounded-lg border border-[#382B1D] bg-[#1C1611] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-medium text-[#D9A441]">
                        {pot.playerName} · {pot.startSolventName}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-sm font-semibold text-[#F7EEDB]">
                        <span>{pot.title}</span>
                        {(pot.quantity ?? 1) > 1 && (
                          <span className="font-mono-nums rounded border border-[#D9A441]/45 bg-[#261D12] px-1.5 py-0.5 text-xs font-bold text-[#F5E6C4]">
                            ×{pot.quantity}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`font-mono-nums shrink-0 text-[11px] font-semibold ${
                          pot.applied || pot.revealedAt ? 'text-[#4ADE80]' : 'text-[#EBB956]'
                        }`}
                      >
                        {pot.applied
                          ? 'Применено'
                          : pot.revealedAt
                          ? 'Раскрыто игроку'
                          : 'Скрыто от игрока'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleDeletePotion(pot.id)}
                        title="Удалить зелье"
                        className="text-[#857966] hover:text-[#FBB6BE]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 text-xs text-[#A69780]">
                    Состав: {pot.ingredientNames.join(' → ')}
                  </div>

                  {pot.totalToxicity !== undefined && (
                    <div className="font-mono-nums mt-1 text-xs text-[#A3E635]">
                      Токсичность: {pot.totalToxicity}/{pot.maxCapacity}{' '}
                      {pot.isPurePoison ? '— ЧИСТЫЙ ЯД' : ''}
                    </div>
                  )}

                  {pot.transmutedSolvent && (
                    <div className="mt-1.5 text-xs font-medium text-[#4DA6C9]">
                      Трансмутация: {pot.transmutedSolvent.name} (Ур. {pot.transmutedSolvent.level})
                    </div>
                  )}

                  {pot.effects && pot.effects.length > 0 ? (
                    <div className="mt-2.5 space-y-1.5 border-t border-[#322619] pt-2">
                      {pot.effects.map((eff) => {
                        const { shortDesc, effectText } = resolvePotionEffectDisplay(
                          eff,
                          effectsCatalog
                        );
                        return (
                          <div key={eff.hexKey} className="space-y-0.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <EffectIcon
                                  symbol={eff.symbol}
                                  color={eff.color}
                                  imageUrl={eff.imageUrl}
                                  size={16}
                                />
                                <span className="truncate font-semibold" style={{ color: eff.color }}>
                                  {eff.name}
                                </span>
                              </div>
                              <span className="font-mono-nums shrink-0 font-semibold text-[#E6D9C2]">
                                Ур. {eff.level} ({eff.occupiedEdges}/6)
                              </span>
                            </div>
                            {showPotionEffectDetails && (
                              <div className="space-y-0.5 pl-5 text-[11px] leading-snug">
                                {shortDesc && (
                                  <div className="text-[#9E8F79]">
                                    <span className="text-[#7E705D]">Описание:</span> {shortDesc}
                                  </div>
                                )}
                                {effectText && (
                                  <div className="text-[#D8CBB4]">
                                    <span className="text-[#9E8F79]">Эффект:</span> {effectText}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    !pot.isPurePoison &&
                    !pot.transmutedSolvent && (
                      <div className="mt-2 text-xs text-[#857966]">Эффекты не собраны</div>
                    )
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    {!pot.applied && !pot.revealedAt && onRevealPotion && (
                      <button
                        type="button"
                        onClick={() => onRevealPotion(pot.id)}
                        className="flex items-center justify-center gap-1 rounded-md border border-[#4ADE80]/45 bg-[#122017] px-3 py-1.5 text-xs font-semibold text-[#86EFAC] hover:bg-[#1A2E21]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Раскрыть игроку
                      </button>
                    )}
                    {!pot.applied && (
                      <button
                        type="button"
                        onClick={() => onApplyPotion(pot.id)}
                        className="flex-1 rounded-md bg-[#D9A441] py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                      >
                        Применить в игре
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSavePotionToMasterBook(pot.id)}
                      className="flex items-center justify-center gap-1 rounded-md border border-[#3E3020] bg-[#120E0B] px-3 py-1.5 text-xs font-medium text-[#D9A441] hover:border-[#D9A441]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      В книгу Мастера
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'hex' && (
          <div className="space-y-4">
            {!selectedHex ? (
              <div className="space-y-3">
                <p className="text-xs text-[#9E8F79]">
                  Нажмите на любой гексагон на поле, чтобы разместить эффект, настроить растворитель («Лимит базы») или видимость для игроков.
                </p>
                {Object.values(boardHexes).some((h) => h.kind === 'solvent') && (
                  <div className="space-y-2 rounded-lg border border-[#382B1D] bg-[#1C1611] p-3">
                    <div className="text-xs font-semibold text-[#BAE6FD]">
                      Растворители на карте (Лимит базы)
                    </div>
                    <div className="space-y-2">
                      {Object.values(boardHexes)
                        .filter((h) => h.kind === 'solvent')
                        .map((sol) => (
                          <div
                            key={sol.key}
                            className="flex items-center justify-between gap-2 rounded border border-[#2C2217] bg-[#120E0B] px-2.5 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-[#EAF6FF]">
                                {sol.solventName || 'Растворитель'}
                              </div>
                              <div className="font-mono-nums text-[11px] text-[#8AB4CE]">
                                ({sol.q}, {sol.r}) · Лимит базы: {sol.toxicityCapacity ?? 3}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                max={30}
                                defaultValue={sol.toxicityCapacity ?? 3}
                                key={`${sol.key}-${sol.toxicityCapacity ?? 3}`}
                                onBlur={async (e) => {
                                  const raw = Number(e.target.value);
                                  const nextCap = Number.isFinite(raw)
                                    ? Math.max(0, Math.min(30, Math.round(raw)))
                                    : 0;
                                  if (nextCap === (sol.toxicityCapacity ?? 3)) return;
                                  const res = await gameTransport.apiFetch('/api/master/board/hex', {
                                    method: 'PUT',
                                    headers: authHeaders,
                                    body: JSON.stringify({
                                      q: sol.q,
                                      r: sol.r,
                                      kind: 'solvent',
                                      solventName: sol.solventName ?? 'Растворитель',
                                      solventImageUrl: sol.solventImageUrl,
                                      toxicityCapacity: nextCap,
                                      visibleToPlayers: sol.visibleToPlayers !== false,
                                    }),
                                  });
                                  if (res.ok) {
                                    onToast(`Лимит базы «${sol.solventName || 'Растворитель'}» → ${nextCap}`);
                                  }
                                }}
                                aria-label={`Лимит базы для ${sol.solventName || 'Растворителя'}`}
                                className="font-mono-nums h-7 w-14 rounded border border-[#3E3020] bg-[#0F0C09] px-1.5 text-center text-xs text-[#4DA6C9] focus:border-[#4DA6C9] focus:outline-none"
                              />
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 rounded-lg border border-[#382B1D] bg-[#1C1611] p-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs text-[#9E8F79]">Выбранный гексагон</div>
                    <div className="font-mono-nums text-sm font-bold text-[#F7EEDB]">
                      ({selectedHex.q}, {selectedHex.r})
                    </div>
                  </div>
                  {existingHex && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleHexForPlayer(selectedHex.key, true, { allPlayers: true })
                        }
                        className="rounded border border-[#4ADE80]/40 bg-[#122017] px-2 py-1 text-[11px] font-medium text-[#86EFAC] hover:bg-[#1A2E21]"
                      >
                        Открыть всем
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleHexForPlayer(selectedHex.key, false, { allPlayers: true })
                        }
                        className="rounded border border-[#3E3020] bg-[#120E0B] px-2 py-1 text-[11px] font-medium text-[#A69780] hover:text-white"
                      >
                        Скрыть от всех
                      </button>
                    </div>
                  )}
                </div>

                {/* Per-player visibility toggles */}
                {existingHex && players.length > 0 && (
                  <div className="space-y-1 border-t border-[#2E2317] pt-2">
                    <div className="text-[11px] font-medium text-[#9E8F79]">
                      Видимость для игроков:
                    </div>
                    <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                      {players.map((p) => {
                        const list = discoveredHexKeysByPlayer?.[p.id] ?? [];
                        const isOpenToPlayer = list.includes(selectedHex.key);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() =>
                              handleToggleHexForPlayer(selectedHex.key, !isOpenToPlayer, {
                                playerId: p.id,
                              })
                            }
                            className={`flex items-center justify-between rounded border px-2.5 py-1 text-xs transition-colors ${
                              isOpenToPlayer
                                ? 'border-[#4ADE80]/45 bg-[#122218] text-[#BBF7D0]'
                                : 'border-[#322619] bg-[#120E0B] text-[#9E8F79] hover:border-[#634C32]'
                            }`}
                          >
                            <span className="truncate font-medium">{p.name}</span>
                            <span className="ml-2 flex shrink-0 items-center gap-1 text-[11px]">
                              {isOpenToPlayer ? (
                                <>
                                  <Eye className="h-3 w-3 text-[#4ADE80]" />
                                  Открыт
                                </>
                              ) : (
                                <>
                                  <EyeOff className="h-3 w-3" />
                                  Скрыт
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Hex Kind Selector */}
            {selectedHex && (
              <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#322719] bg-[#120F0B] p-1 text-xs">
                {(
                  [
                    { id: 'effect', label: 'Эффект' },
                    { id: 'solvent', label: 'Растворитель' },
                    { id: 'empty', label: 'Пустой' },
                  ] as const
                ).map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    onClick={() => setHexKind(k.id)}
                    className={`rounded py-1.5 font-medium transition-colors ${
                      hexKind === k.id
                        ? 'bg-[#D9A441] text-[#14100B]'
                        : 'text-[#A69780] hover:text-white'
                    }`}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            )}

            {/* Save Hexagon button placed above the effects list */}
            {selectedHex && hexKind !== 'solvent' && (
              <button
                type="button"
                onClick={handleSaveHex}
                className="w-full rounded-lg bg-[#D9A441] py-2.5 text-sm font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                Сохранить гексагон
              </button>
            )}

            {/* Custom Effect Creation, Editing & Known Effects List */}
            {(!selectedHex || hexKind === 'effect') && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#D8CBB4]">
                    Создание и редактирование эффекта
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      if (showCreateEffect) {
                        resetEffectForm();
                        setShowCreateEffect(false);
                      } else {
                        resetEffectForm();
                        setShowCreateEffect(true);
                      }
                    }}
                    className="flex items-center gap-1 rounded border border-[#D9A441]/55 bg-[#231B12] px-2.5 py-1 text-xs font-medium text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {showCreateEffect ? 'Скрыть форму' : 'Создать эффект'}
                  </button>
                </div>

                {(showCreateEffect || effectList.length === 0) && (
                  <form
                    onSubmit={handleSaveEffect}
                    className="space-y-3 rounded-lg border border-[#D9A441]/35 bg-[#1B1610] p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#F7EEDB]">
                        {editingEffectId ? 'Редактирование эффекта' : 'Новый авторский эффект'}
                      </span>
                      {editingEffectId && (
                        <button
                          type="button"
                          onClick={() => {
                            resetEffectForm();
                            setShowCreateEffect(false);
                          }}
                          className="text-[11px] text-[#9E8F79] hover:text-white"
                        >
                          Отмена
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={effName}
                      onChange={(e) => setEffName(e.target.value)}
                      placeholder="Название (например, Огненное дыхание)"
                      required
                      className="w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                    />

                    <div>
                      <label className="mb-1 block text-[11px] text-[#9E8F79]">Описание</label>
                      <input
                        type="text"
                        value={effDesc}
                        onChange={(e) => setEffDesc(e.target.value)}
                        placeholder="Краткое художественное описание..."
                        className="w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-[11px] text-[#9E8F79]">
                        Эффект (введите /lvl/, чтобы подставилось значение уровня)
                      </label>
                      <input
                        type="text"
                        value={effTemplate}
                        onChange={(e) => setEffTemplate(e.target.value)}
                        placeholder="Например: Восстанавливает /lvl/ HP или наносит /lvl/ урона"
                        className="w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                      />
                    </div>

                    {/* Custom Effect Image Upload */}
                    <div className="flex items-center gap-2.5">
                      <label className="flex cursor-pointer items-center gap-1.5 rounded border border-[#3E3020] bg-[#120E0B] px-2.5 py-1.5 text-xs text-[#F5E6C4] hover:border-[#D9A441]">
                        <Upload className="h-3.5 w-3.5 text-[#D9A441]" />
                        Своя картинка
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={(e) => handleImagePick(e, setEffImageUrl)}
                          className="hidden"
                        />
                      </label>
                      {effImageUrl && (
                        <>
                          <img
                            src={effImageUrl}
                            alt=""
                            className="h-8 w-8 rounded-full border border-[#D9A441]/60 object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setEffImageUrl(undefined)}
                            className="text-[#9E8F79] hover:text-[#FBB6BE]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>

                    {!effImageUrl && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#9E8F79]">
                          <span>Символ на поле:</span>
                          {EFFECT_SYMBOLS.length > COMMON_EFFECT_SYMBOLS_COUNT && (
                            <button
                              type="button"
                              onClick={() => setShowAllEffectIcons((v) => !v)}
                              className="font-medium text-[#D9A441] hover:underline"
                            >
                              {showAllEffectIcons
                                ? 'Свернуть (топ 20)'
                                : `Показать все (${EFFECT_SYMBOLS.length})`}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-8 gap-1">
                          {(showAllEffectIcons
                            ? EFFECT_SYMBOLS
                            : EFFECT_SYMBOLS.slice(0, COMMON_EFFECT_SYMBOLS_COUNT)
                          ).map((sym) => (
                            <button
                              key={sym.id}
                              type="button"
                              title={sym.label}
                              onClick={() => setEffSymbol(sym.id)}
                              className={`flex h-8 items-center justify-center rounded border transition-colors ${
                                effSymbol === sym.id
                                  ? 'border-[#D9A441] bg-[#2C2216]'
                                  : 'border-[#322619] bg-[#120E0B] hover:border-[#6B553A]'
                              }`}
                            >
                              <EffectIcon symbol={sym.id} color={effColor} size={18} />
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <div className="mb-1.5 text-[11px] text-[#9E8F79]">Цвет эффекта:</div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {EFFECT_COLORS.map((col) => (
                          <button
                            key={col}
                            type="button"
                            onClick={() => setEffColor(col)}
                            style={{ backgroundColor: col }}
                            className={`h-6 w-6 rounded-full border-2 transition-transform ${
                              effColor === col
                                ? 'scale-110 border-[#F7EEDB]'
                                : 'border-transparent opacity-80 hover:opacity-100'
                            }`}
                            aria-label={`Цвет ${col}`}
                          />
                        ))}
                        <label
                          title="Выбрать произвольный цвет из палитры"
                          className="flex h-6 cursor-pointer items-center gap-1.5 rounded-full border border-[#4D3B26] bg-[#120E0B] px-2 text-[11px] text-[#F5E6C4] hover:border-[#D9A441]"
                        >
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-white/40"
                            style={{ backgroundColor: effColor }}
                          />
                          <span>Палитра</span>
                          <input
                            type="color"
                            value={effColor}
                            onChange={(e) => setEffColor(e.target.value)}
                            className="sr-only"
                          />
                        </label>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowLevelDescs((v) => !v)}
                      className="text-[11px] text-[#D9A441] hover:underline"
                    >
                      {showLevelDescs
                        ? 'Скрыть изменения по уровням (1–5)'
                        : '+ Указать изменения для уровней 1–5 (/lvl/)'}
                    </button>

                    {showLevelDescs && (
                      <div className="space-y-1.5">
                        {[0, 1, 2, 3, 4].map((idx) => (
                          <div key={idx} className="flex items-center gap-1.5">
                            <span className="font-mono-nums w-12 shrink-0 text-[10px] text-[#9E8F79]">
                              Ур. {idx + 1}:
                            </span>
                            <input
                              type="text"
                              value={effLevels[idx]}
                              onChange={(e) => {
                                const next = [...effLevels] as [
                                  string,
                                  string,
                                  string,
                                  string,
                                  string,
                                ];
                                next[idx] = e.target.value;
                                setEffLevels(next);
                              }}
                              placeholder={`Значение /lvl/ для ур. ${idx + 1} (${idx + 2} гр.)`}
                              className="w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-[11px] text-[#F7EEDB]"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="w-full rounded-md bg-[#D9A441] py-2 font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                    >
                      {editingEffectId ? 'Сохранить изменения' : 'Сохранить эффект'}
                    </button>
                  </form>
                )}

                {/* Always show Known Effects list below create/edit form */}
                <div className="space-y-2 border-t border-[#2E2317] pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#D8CBB4]">
                      Известные эффекты (
                      {effSearch.trim()
                        ? `${filteredEffectList.length} / ${effectList.length}`
                        : effectList.length}
                      )
                    </div>
                  </div>
                  {effectList.length > 0 && (
                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9E8F79]" />
                      <input
                        type="text"
                        value={effSearch}
                        onChange={(e) => setEffSearch(e.target.value)}
                        placeholder="Поиск эффекта по названию или описанию..."
                        aria-label="Поиск эффекта"
                        className="h-8 w-full rounded border border-[#3E3020] bg-[#0F0C09] pr-7 pl-8 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                      />
                      {effSearch && (
                        <button
                          type="button"
                          onClick={() => setEffSearch('')}
                          aria-label="Очистить поиск эффектов"
                          className="absolute top-1/2 right-2 -translate-y-1/2 text-[#9E8F79] hover:text-white"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                  {effectList.length === 0 ? (
                    <p className="text-[11px] text-[#8E7F69]">
                      Пока нет ни одного эффекта. Создайте первый эффект выше.
                    </p>
                  ) : filteredEffectList.length === 0 ? (
                    <p className="text-[11px] text-[#8E7F69]">
                      Ничего не найдено по запросу «{effSearch}».
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredEffectList.map((eff) => (
                        <div
                          key={eff.id}
                          className={`flex items-center justify-between gap-2 rounded-lg border p-2 transition-colors ${
                            hexEffectId === eff.id
                              ? 'border-[#D9A441] bg-[#281F14]'
                              : 'border-[#382B1D] bg-[#18130E] hover:border-[#634C32]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setHexEffectId(eff.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs"
                          >
                            <EffectIcon
                              symbol={eff.symbol}
                              color={eff.color}
                              imageUrl={eff.imageUrl}
                              size={22}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-[#F7EEDB]">{eff.name}</div>
                              {(eff.shortDesc || eff.effectTemplate || eff.levelDescriptions?.[0]) && (
                                <div className="truncate text-[10px] text-[#9E8F79]">
                                  {eff.shortDesc ? `${eff.shortDesc} · ` : ''}
                                  {formatEffectText(eff, 1)}
                                </div>
                              )}
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEditEffect(eff)}
                              title="Редактировать эффект"
                              className="rounded p-1 text-[#A69780] hover:text-[#D9A441]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEffect(eff.id)}
                              title="Удалить эффект"
                              className="rounded p-1 text-[#857966] hover:text-[#FBB6BE]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {selectedHex && hexKind === 'solvent' && (
              <div className="space-y-3 rounded-lg border border-[#382B1D] bg-[#1C1611] p-3.5 text-xs">
                <div>
                  <label className="block text-[#A69780]">Название растворителя</label>
                  <input
                    type="text"
                    value={hexSolventName}
                    onChange={(e) => setHexSolventName(e.target.value)}
                    className="mt-1 w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-sm text-[#F7EEDB]"
                  />
                </div>
                <div className="flex items-center gap-2.5">
                  <label className="flex cursor-pointer items-center gap-1.5 rounded border border-[#3E3020] bg-[#120E0B] px-2.5 py-1.5 text-xs text-[#BAE6FD] hover:border-[#4DA6C9]">
                    <Upload className="h-3.5 w-3.5 text-[#4DA6C9]" />
                    Картинка растворителя
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => handleImagePick(e, setHexSolventImageUrl)}
                      className="hidden"
                    />
                  </label>
                  {hexSolventImageUrl && (
                    <>
                      <img
                        src={hexSolventImageUrl}
                        alt=""
                        className="h-8 w-8 rounded-full border border-[#4DA6C9]/60 object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setHexSolventImageUrl(undefined)}
                        className="text-[#9E8F79] hover:text-[#FBB6BE]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
                <div>
                  <label className="block text-[#A69780]">
                    Лимит базы (вместимость яда растворителя)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={hexToxicityCap}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setHexToxicityCap(
                        Number.isFinite(n) ? Math.max(0, Math.min(30, Math.round(n))) : 0
                      );
                    }}
                    className="font-mono-nums mt-1 w-full rounded border border-[#3E3020] bg-[#0F0C09] px-2.5 py-1.5 text-sm text-[#4DA6C9]"
                  />
                  <p className="mt-1 text-[10px] text-[#8E7F69]">
                    К этому значению прибавляется уровень алхимика и его модификатор яда (можно поставить 0).
                  </p>
                </div>
                <label className="flex items-center gap-2 text-[#D8CBB4]">
                  <input
                    type="checkbox"
                    checked={hexVisible}
                    onChange={(e) => setHexVisible(e.target.checked)}
                  />
                  Виден игрокам сразу (точка старта)
                </label>
              </div>
            )}

            {selectedHex && hexKind === 'solvent' && (
              <button
                type="button"
                onClick={handleSaveHex}
                className="w-full rounded-lg bg-[#D9A441] py-2.5 text-sm font-semibold text-[#14100B] hover:bg-[#E6B85C]"
              >
                Сохранить гексагон
              </button>
            )}
          </div>
        )}

        {tab === 'ingredients' && (
          <div className="space-y-5">
            <button
              type="button"
              onClick={() => onOpenIngredientBuilder(null)}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#D9A441] py-3 text-sm font-bold text-[#14100B] shadow-lg hover:bg-[#E6B85C]"
            >
              <PlusCircle className="h-4 w-4" />
              Открыть расширенный конструктор ингредиента
            </button>

            {/* Custom Ingredient Types Manager */}
            <div className="space-y-2.5 rounded-lg border border-[#382B1D] bg-[#1C1611] p-3.5 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#F7EEDB]">
                <Layers className="h-4 w-4 text-[#D9A441]" />
                Типы ингредиентов ({categories.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {categories.map((cat) => {
                  const catStyle = getCategoryStyle(cat.id, categories);
                  return (
                    <span
                      key={cat.id}
                      style={{ borderColor: cat.accent }}
                      className="inline-flex items-center gap-1.5 rounded border bg-[#120E0B] px-2 py-1 text-[11px] font-medium text-[#F7EEDB]"
                    >
                      <EffectIcon symbol={catStyle.icon} color={cat.accent} size={13} />
                      <span>{cat.name}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCatId(cat.id);
                          setEditCatName(cat.name);
                          setEditCatSingular(cat.singularLabel);
                          setEditCatAccent(cat.accent);
                          setEditCatIcon(catStyle.icon);
                          const symIdx = EFFECT_SYMBOLS.findIndex((s) => s.id === catStyle.icon);
                          setShowAllEditCatIcons(symIdx >= COMMON_EFFECT_SYMBOLS_COUNT);
                        }}
                        title="Настроить тип и иконку"
                        className="text-[#9E8F79] hover:text-[#D9A441]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      {!cat.isDefault && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCategory(cat.id)}
                          title="Удалить тип"
                          className="text-[#9E8F79] hover:text-[#FBB6BE]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>

              {editingCatId && (
                <form
                  onSubmit={handleSaveEditCategory}
                  className="space-y-2 rounded-md border border-[#D9A441]/45 bg-[#16110C] p-2.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#F5E6C4]">Редактирование типа</span>
                    <button
                      type="button"
                      onClick={() => setEditingCatId(null)}
                      className="text-[11px] text-[#9E8F79] hover:text-white"
                    >
                      Отмена
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={editCatName}
                      onChange={(e) => setEditCatName(e.target.value)}
                      required
                      placeholder="Название"
                      className="rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-xs text-[#F7EEDB]"
                    />
                    <input
                      type="text"
                      value={editCatSingular}
                      onChange={(e) => setEditCatSingular(e.target.value)}
                      placeholder="В ед. числе"
                      className="rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-xs text-[#F7EEDB]"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {EFFECT_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setEditCatAccent(col)}
                        style={{ backgroundColor: col }}
                        className={`h-5 w-5 rounded-full border-2 ${
                          editCatAccent === col ? 'border-white' : 'border-transparent'
                        }`}
                      />
                    ))}
                    <label
                      title="Выбрать произвольный цвет из палитры"
                      className="flex h-5 cursor-pointer items-center gap-1 rounded-full border border-[#4D3B26] bg-[#120E0B] px-1.5 text-[10px] text-[#F5E6C4] hover:border-[#D9A441]"
                    >
                      <span
                        className="h-3 w-3 rounded-full border border-white/40"
                        style={{ backgroundColor: editCatAccent }}
                      />
                      <span>Палитра</span>
                      <input
                        type="color"
                        value={editCatAccent}
                        onChange={(e) => setEditCatAccent(e.target.value)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-[#9E8F79]">
                      <span>Иконка типа:</span>
                      <button
                        type="button"
                        onClick={() => setShowAllEditCatIcons((v) => !v)}
                        className="text-[#D9A441] hover:underline"
                      >
                        {showAllEditCatIcons
                          ? 'Свернуть (топ 20)'
                          : `Показать все (${EFFECT_SYMBOLS.length})`}
                      </button>
                    </div>
                    <div className="grid grid-cols-10 gap-1">
                      {(showAllEditCatIcons
                        ? EFFECT_SYMBOLS
                        : EFFECT_SYMBOLS.slice(0, COMMON_EFFECT_SYMBOLS_COUNT)
                      ).map((sym) => (
                        <button
                          key={sym.id}
                          type="button"
                          title={sym.label}
                          onClick={() => setEditCatIcon(sym.id)}
                          className={`flex h-7 items-center justify-center rounded border transition-colors ${
                            editCatIcon === sym.id
                              ? 'border-[#D9A441] bg-[#2C2216]'
                              : 'border-[#322619] bg-[#120E0B] hover:border-[#6B553A]'
                          }`}
                        >
                          <EffectIcon symbol={sym.id} color={editCatAccent} size={15} />
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="w-full rounded bg-[#D9A441] py-1.5 text-xs font-semibold text-[#14100B] hover:bg-[#E6B85C]"
                  >
                    Сохранить тип
                  </button>
                </form>
              )}

              <form onSubmit={handleCreateCategory} className="space-y-2 border-t border-[#2E2317] pt-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={catName}
                    onChange={(e) => setCatName(e.target.value)}
                    placeholder="Название (напр. Эссенции)"
                    required
                    className="rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-xs text-[#F7EEDB]"
                  />
                  <input
                    type="text"
                    value={catSingular}
                    onChange={(e) => setCatSingular(e.target.value)}
                    placeholder="В ед. числе (Эссенция)"
                    className="rounded border border-[#3E3020] bg-[#0F0C09] px-2 py-1 text-xs text-[#F7EEDB]"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#9E8F79]">
                    <span>Иконка на карточках:</span>
                    <button
                      type="button"
                      onClick={() => setShowAllCatIcons((v) => !v)}
                      className="text-[#D9A441] hover:underline"
                    >
                      {showAllCatIcons
                        ? 'Свернуть (топ 20)'
                        : `Показать все (${EFFECT_SYMBOLS.length})`}
                    </button>
                  </div>
                  <div className="grid grid-cols-10 gap-1">
                    {(showAllCatIcons
                      ? EFFECT_SYMBOLS
                      : EFFECT_SYMBOLS.slice(0, COMMON_EFFECT_SYMBOLS_COUNT)
                    ).map((sym) => (
                      <button
                        key={sym.id}
                        type="button"
                        title={sym.label}
                        onClick={() => setCatIcon(sym.id)}
                        className={`flex h-7 items-center justify-center rounded border transition-colors ${
                          catIcon === sym.id
                            ? 'border-[#D9A441] bg-[#2C2216]'
                            : 'border-[#322619] bg-[#120E0B] hover:border-[#6B553A]'
                        }`}
                      >
                        <EffectIcon symbol={sym.id} color={catAccent} size={15} />
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {EFFECT_COLORS.map((col) => (
                      <button
                        key={col}
                        type="button"
                        onClick={() => setCatAccent(col)}
                        style={{ backgroundColor: col }}
                        className={`h-5 w-5 rounded-full border-2 ${
                          catAccent === col ? 'border-white' : 'border-transparent'
                        }`}
                      />
                    ))}
                    <label
                      title="Выбрать произвольный цвет из палитры"
                      className="flex h-5 cursor-pointer items-center gap-1 rounded-full border border-[#4D3B26] bg-[#120E0B] px-1.5 text-[10px] text-[#F5E6C4] hover:border-[#D9A441]"
                    >
                      <span
                        className="h-3 w-3 rounded-full border border-white/40"
                        style={{ backgroundColor: catAccent }}
                      />
                      <span>Палитра</span>
                      <input
                        type="color"
                        value={catAccent}
                        onChange={(e) => setCatAccent(e.target.value)}
                        className="sr-only"
                      />
                    </label>
                  </div>
                  <button
                    type="submit"
                    className="rounded border border-[#D9A441]/60 bg-[#251D12] px-2.5 py-1 text-[11px] font-semibold text-[#F5E6C4] hover:bg-[#D9A441] hover:text-[#14100B]"
                  >
                    + Добавить тип
                  </button>
                </div>
              </form>
            </div>

            {/* Created Ingredients Catalog */}
            {ingredients.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-[#A69780]">
                    База ингредиентов (
                    {ingBaseSearch.trim()
                      ? `${filteredMasterIngredients.length} / ${ingredients.length}`
                      : ingredients.length}
                    )
                  </div>
                  <div className="flex items-center gap-1 rounded border border-[#3E3020] bg-[#0F0C09] px-1.5 py-1 text-[11px] text-[#F7EEDB]">
                    <ArrowUpDown className="h-3 w-3 shrink-0 text-[#9E8F79]" />
                    <select
                      value={ingBaseSort}
                      onChange={(e) => setIngBaseSort(e.target.value as typeof ingBaseSort)}
                      aria-label="Сортировка базы ингредиентов"
                      className="bg-transparent text-[11px] text-[#F7EEDB] focus:outline-none"
                    >
                      <option value="default" className="bg-[#17130F]">По умолчанию</option>
                      <option value="name_asc" className="bg-[#17130F]">Название: А → Я</option>
                      <option value="name_desc" className="bg-[#17130F]">Название: Я → А</option>
                      <option value="category" className="bg-[#17130F]">По типу</option>
                      <option value="toxicity_asc" className="bg-[#17130F]">Ядовитость: меньше → больше</option>
                      <option value="toxicity_desc" className="bg-[#17130F]">Ядовитость: больше → меньше</option>
                      <option value="elements_asc" className="bg-[#17130F]">Схема: короче → длиннее</option>
                      <option value="elements_desc" className="bg-[#17130F]">Схема: длиннее → короче</option>
                    </select>
                  </div>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#9E8F79]" />
                  <input
                    type="text"
                    value={ingBaseSearch}
                    onChange={(e) => setIngBaseSearch(e.target.value)}
                    placeholder="Поиск в базе ингредиентов..."
                    aria-label="Поиск в базе ингредиентов"
                    className="h-8 w-full rounded border border-[#3E3020] bg-[#0F0C09] pr-7 pl-8 text-xs text-[#F7EEDB] placeholder-[#6B5E4C] focus:border-[#D9A441] focus:outline-none"
                  />
                  {ingBaseSearch && (
                    <button
                      type="button"
                      onClick={() => setIngBaseSearch('')}
                      aria-label="Очистить поиск ингредиентов"
                      className="absolute top-1/2 right-2 -translate-y-1/2 text-[#9E8F79] hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {filteredMasterIngredients.length === 0 ? (
                  <p className="text-[11px] text-[#8E7F69]">
                    Ничего не найдено по запросу «{ingBaseSearch}».
                  </p>
                ) : (
                  filteredMasterIngredients.map((ing) => {
                  const style = getCategoryStyle(ing.category, categories);
                  const pat = getIngredientPattern(ing);
                  const linesCount = pat.segments.length + pat.benzeneRings.length;
                  return (
                    <div
                      key={ing.id}
                      className="flex items-center justify-between gap-3 rounded border border-[#382B1D] bg-[#1C1611] px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <FixedPatternMiniSvg
                          ingredient={ing}
                          prep={getDefaultPrepState()}
                          color={style.accent}
                          size={38}
                        />
                        {ing.imageUrl && (
                          <img
                            src={ing.imageUrl}
                            alt=""
                            className="h-7 w-7 shrink-0 rounded border border-white/15 object-cover"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="truncate font-semibold" style={{ color: style.accent }}>
                            {ing.name}
                          </div>
                          <div className="text-[11px] text-[#9E8F79]">
                            {ing.categoryLabel} · {linesCount} эл. · Яд {ing.toxicity}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenIngredientBuilder(ing)}
                          title="Редактировать ингредиент"
                          className="rounded p-1 text-[#A69780] hover:text-[#D9A441]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteIngredient(ing.id)}
                          title="Удалить ингредиент"
                          className="rounded p-1 text-[#A69780] hover:text-[#FBB6BE]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
