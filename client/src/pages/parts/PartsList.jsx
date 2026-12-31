import React, { useState, useEffect, useMemo } from "react";
import { useSelector } from "react-redux";
import { HistoryButton, StockBatch, StockHistory, VariantFilters } from "./InventoryTools";
import { partLabel, stockSuggestions } from "../../utils/partVariants";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  Package,
  Plus,
  Search,
  AlertTriangle,
  ArrowLeft,
  Edit2,
  Trash2,
  Layers,
  X,
  Tag,
} from "lucide-react";
import toast from "react-hot-toast";
import Swal from "sweetalert2";
import { useDebounce } from "../../hooks/useDebounce";
import { partsService } from "../../services/partsService";
import {
  Card,
  EmptyState,
  TableSkeleton,
} from "../../components/common/Card";
import { Badge } from "../../components/common/Badge";
import { Button, SubmitForm } from "../../components/common/Button";
import { Modal } from "../../components/common/Modal";
import { SpatialPagination } from "../../components/common/SpatialPagination";
import { SpatialSelect } from "../../components/common/SpatialSelect";
import { StockInput } from "./StockInput";
import { SpatialDateFilter } from "../../components/common/SpatialDateFilter";
import { BulkActionBar } from "../../components/common/BulkActionBar";
import {
  MAX_CURRENCY_AMOUNT,
  MAX_QUANTITY,
  numberInputProps,
} from "../../utils/numberInput";
import { useLatestRequest } from '../../hooks/useLatestRequest';

const emptyPart = {
  name: "",
  brand: "",
  category: "Phone",
  purchase_cost: 0,
  selling_price: 0,
  stock_quantity: 0,
  minimum_stock: 2,
  compatible_models: "",
  variant_color: "",
  variant_quality: "",
  supplier: "",
  warranty: "15 Days",
  serial_number: "",
  imei: "",
};
const emptyFilters = { brand: "", model: "", search: "" };

const partSchema = z.object({
  name: z.string().min(2, "Part name is required"),
  brand: z.string().optional(),
  category: z.string().default("Display"),
  purchase_cost: z.number().min(0).max(MAX_CURRENCY_AMOUNT).default(0),
  selling_price: z
    .number()
    .min(0, "Selling price must be positive")
    .max(MAX_CURRENCY_AMOUNT),
  stock_quantity: z.number().int().min(0).max(MAX_QUANTITY).default(0),
  minimum_stock: z.number().int().min(0).max(MAX_QUANTITY).default(2),
  compatible_models: z.string().optional(),
  variant_color: z.string().trim().max(60).optional(),
  variant_quality: z.string().trim().max(60).optional(),
  supplier: z.string().optional(),
  warranty: z.string().optional(),
  serial_number: z.string().optional(),
  imei: z.string().optional(),
});

export const PartsList = () => {
  const role = useSelector(state => state.auth.user?.role_id);
  const canManage = ["admin", "developer", "technician"].includes(role);
  const [batch, setBatch] = useState(null);
  const [history, setHistory] = useState(null);
  const [index, setIndex] = useState([]);
  const [filters, setFilters] = useState(emptyFilters);
  const [categoryFilters, setCategoryFilters] = useState(emptyFilters);
  const categoryQuery = useDebounce(categoryFilters.search, 300);
  const [parts, setParts] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [datePreset, setDatePreset] = useState("ALL");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 500);
  const [categoryFilter, setCategoryFilter] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modals
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAdjustModalOpen, setIsAdjustModalOpen] = useState(false);
  const [selectedPartForAdjust, setSelectedPartForAdjust] = useState(null);
  const [adjustQuantity, setAdjustQuantity] = useState(0);
  const [adjustNotes, setAdjustNotes] = useState("");

  // Active Tab: 'parts' | 'categories'
  const [activeTab, setActiveTab] = useState("categories");

  // Category Management State
  const [categories, setCategories] = useState([
    "Screen / Display",
    "Display",
    "Battery",
    "Charging Port",
    "Camera",
    "Speaker",
    "Housing",
    "Motherboard",
    "Accessories",
    "Back Glass",
    "Touch Glass",
    "Flex Cable",
    "Tools & Consumables",
  ]);
  const [categoryDetails, setCategoryDetails] = useState([]);
  const [categorySearch, setCategorySearch] = useState("");
  const [selectedCategoryNames, setSelectedCategoryNames] = useState([]);
  const [loadingCategories, setLoadingCategories] = useState(false);

  // Category cards / items view state
  const [categoryViewMode, setCategoryViewMode] = useState("cards"); // 'cards' | 'table' | 'items'
  const [selectedCategoryName, setSelectedCategoryName] = useState(null);
  const [categoryItems, setCategoryItems] = useState([]);
  const [categoryItemsLoading, setCategoryItemsLoading] = useState(false);
  const [categoryItemsPage, setCategoryItemsPage] = useState(1);
  const [categoryItemsPageSize, setCategoryItemsPageSize] = useState(10);
  const [categoryItemsTotal, setCategoryItemsTotal] = useState(0);
  const [selectedCategoryItemIds, setSelectedCategoryItemIds] = useState(
    new Set(),
  );
  const [editingPart, setEditingPart] = useState(null);
  const [hasImei, setHasImei] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [isCreatingCategoryInline, setIsCreatingCategoryInline] =
    useState(false);
  const [inlineCategoryInput, setInlineCategoryInput] = useState("");

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(partSchema),
    defaultValues: emptyPart,
  });

  const currentBrand = watch("brand");
  const suggestions = useMemo(() => stockSuggestions(index, currentBrand), [index, currentBrand]);
  const stockInput = (name, label, placeholder, maxLength) => (
    <Controller name={name} control={control} render={({ field }) => (
      <StockInput {...field} label={label} options={suggestions[name]}
        placeholder={placeholder} maxLength={maxLength} />
    )} />
  );

  const beginCategoriesRequest = useLatestRequest();
  const fetchCategories = async () => {
    const isLatest = beginCategoriesRequest();
    try {
      setLoadingCategories(true);
      const res = await partsService.getCategories();
      if (!isLatest()) return;
      const catList = Array.isArray(res) ? res : res.categories || [];
      const detList =
        res.details ||
        catList.map((c) => ({
          name: c,
          count: 0,
          is_custom: !(
            c === "Screen / Display" ||
            c === "Display" ||
            c === "Battery" ||
            c === "Charging Port" ||
            c === "Camera" ||
            c === "Speaker" ||
            c === "Housing" ||
            c === "Motherboard" ||
            c === "Accessories"
          ),
        }));
      setIndex(res.inventory || []);
      setCategories(catList);
      setCategoryDetails(detList);
    } catch {
      // Keep defaults
    } finally {
      if (isLatest()) setLoadingCategories(false);
    }
  };

  const beginCategoryItemsRequest = useLatestRequest();
  const fetchCategoryItems = async (
    categoryName,
    pageNum = categoryItemsPage,
    sizeNum = categoryItemsPageSize,
  ) => {
    if (!categoryName) return;
    const isLatest = beginCategoryItemsRequest();
    setCategoryItemsLoading(true);
    try {
      const res = await partsService.getParts({
        category: categoryName,
        brand: categoryFilters.brand,
        model: categoryFilters.model,
        search: categoryQuery,
        limit: sizeNum,
        offset: (pageNum - 1) * sizeNum,
      });
      if (!isLatest()) return;
      const items = res.parts || res || [];
      const totalCount =
        res.total ?? (Array.isArray(res) ? res.length : items.length);
      if (pageNum > 1 && !items.length) {
        setCategoryItemsPage(Math.max(1, Math.ceil(totalCount / sizeNum)));
      }
      setCategoryItems(items);
      setCategoryItemsTotal(totalCount);
    } catch {
      if (!isLatest()) return;
      toast.error(`Failed to load items for ${categoryName}`);
    } finally {
      if (isLatest()) setCategoryItemsLoading(false);
    }
  };

  const openCategory = (name) => {
    setCategoryItems([]);
    setCategoryItemsTotal(0);
    setCategoryItemsLoading(true);
    setSelectedCategoryName(name);
    setCategoryViewMode("items");
    setCategoryItemsPage(1);
    setCategoryFilters(emptyFilters);
    setSelectedCategoryItemIds(new Set());
  };

  useEffect(() => {
    if (categoryViewMode === "items") fetchCategoryItems(selectedCategoryName);
  }, [selectedCategoryName, categoryViewMode, categoryItemsPage, categoryItemsPageSize,
    categoryFilters.brand, categoryFilters.model, categoryQuery]);

  const handleCategoryItemsPageChange = (newPage) => {
    setCategoryItemsPage(newPage);
  };

  const handleCategoryItemsPageSizeChange = (newSize) => {
    setCategoryItemsPageSize(newSize);
    setCategoryItemsPage(1);
  };

  useEffect(() => {
    fetchCategories();
  }, []);

  const beginPartsRequest = useLatestRequest();
  const fetchParts = async (pageNum = page, sizeNum = pageSize) => {
    const isLatest = beginPartsRequest();
    try {
      setLoading(true);
      const params = {
        search: debouncedSearch,
        brand: filters.brand,
        model: filters.model,
        category: categoryFilter,
        lowStockOnly: lowStockOnly ? "true" : undefined,
        limit: sizeNum,
        offset: (pageNum - 1) * sizeNum,
      };
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const res = await partsService.getParts(params);
      if (!isLatest()) return;
      const items = res.parts || res || [];
      const totalCount = res.total ?? items.length;
      if (pageNum > 1 && !items.length) {
        setPage(Math.max(1, Math.ceil(totalCount / sizeNum)));
      }
      setParts(items);
      setTotal(totalCount);
    } catch {
      if (!isLatest()) return;
      toast.error("Failed to load parts inventory");
    } finally {
      if (isLatest()) setLoading(false);
    }
  };

  useEffect(() => {
    fetchParts(page, pageSize);
  }, [
    debouncedSearch,
    filters.brand,
    filters.model,
    categoryFilter,
    lowStockOnly,
    page,
    pageSize,
    startDate,
    endDate,
  ]);

  const handleDateFilterChange = ({ preset, startDate: s, endDate: e }) => {
    setDatePreset(preset || "ALL");
    setStartDate(s || "");
    setEndDate(e || "");
    setPage(1);
    setSelectedIds([]);
  };

  const toggleSelectAll = () => {
    const pageIds = parts.map((p) => p.id);
    const allSelected =
      pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds(selectedIds.filter((id) => !pageIds.includes(id)));
    } else {
      const merged = Array.from(new Set([...selectedIds, ...pageIds]));
      setSelectedIds(merged);
    }
  };

  const toggleSelectRow = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkDelete = () => {
    if (selectedIds.length === 0) return;
    return Swal.fire({
      title: `Delete ${selectedIds.length} Part(s)?`,
      text: "Are you sure you want to remove the selected parts from the catalog?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: `Yes, Delete (${selectedIds.length}) Parts`,
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          const res = await partsService.bulkDeleteParts(selectedIds);
          toast.success(res.message || `Deleted ${selectedIds.length} parts`);
          setSelectedIds([]);
          setSelectedCategoryItemIds(new Set());
          await Promise.all([fetchParts(page, pageSize), fetchCategories(), selectedCategoryName && fetchCategoryItems(selectedCategoryName)]);
        } catch (err) {
          toast.error(err.message || "Failed to delete parts");
        }
      }
    });
  };

  const onAddSubmit = async (data) => {
    try {
      let targetCategory = data.category;
      if (isCreatingCategoryInline && inlineCategoryInput.trim()) {
        const clean = inlineCategoryInput.trim();
        await partsService.createCategory(clean);
        targetCategory = clean;
        setCategories((prev) => Array.from(new Set([...prev, clean])).sort());
      }
      const partPayload = {
        ...data,
        category: targetCategory,
        serial_number: data.serial_number ? data.serial_number.trim() : "",
        imei: hasImei && data.imei ? data.imei.trim() : "",
      };
      if (editingPart) {
        await partsService.updatePart(editingPart.id, partPayload);
        toast.success(`"${data.name}" updated successfully!`);
      } else {
        await partsService.createPart(partPayload);
        toast.success("Part added to inventory!");
      }
      setIsAddModalOpen(false);
      setEditingPart(null);
      setIsCreatingCategoryInline(false);
      setInlineCategoryInput("");
      reset();
      await Promise.all([
        fetchParts(),
        fetchCategories(),
        selectedCategoryName && fetchCategoryItems(selectedCategoryName),
      ]);
    } catch (err) {
      toast.error(
        err.message ||
          (editingPart ? "Failed to update part" : "Failed to add part"),
      );
    }
  };

  const insideCategory = activeTab === "categories" && categoryViewMode === "items";
  const openNewPart = () => {
    const selected = insideCategory ? categoryFilters : activeTab === "parts" ? filters : emptyFilters;
    const category = insideCategory ? selectedCategoryName : activeTab === "parts" ? categoryFilter : "";
    setEditingPart(null);
    setHasImei(false);
    setIsCreatingCategoryInline(false);
    setInlineCategoryInput("");
    reset({
      ...emptyPart,
      category: category || emptyPart.category,
      brand: selected.brand,
      compatible_models: selected.model,
    });
    setIsAddModalOpen(true);
  };

  const handleOpenEdit = (part) => {
    setEditingPart(part);
    setHasImei(Boolean(part.imei && String(part.imei).trim()));
    setIsCreatingCategoryInline(false);
    setInlineCategoryInput("");
    reset({
      name: part.name || "",
      brand: part.brand || "",
      category: part.category || "Phone",
      purchase_cost: Number(part.purchase_cost || 0),
      selling_price: Number(part.selling_price || 0),
      stock_quantity: Number(part.stock_quantity ?? part.quantity ?? 0),
      minimum_stock: Number(part.minimum_stock ?? 2),
      variant_color: part.variant_color || "",
      variant_quality: part.variant_quality || "",
      compatible_models: part.compatible_models || part.model_compatibility || "",
      supplier: part.supplier || "",
      warranty: part.warranty || "15 Days",
      serial_number: part.serial_number || "",
      imei: part.imei || "",
    });
    setIsAddModalOpen(true);
  };

  const handleCreateCategory = async (e) => {
    if (e) e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) {
      toast.error("Please enter a category name");
      return;
    }
    try {
      setIsSavingCategory(true);
      const res = await partsService.createCategory(clean);
      toast.success(res.message || `Category "${clean}" created!`);
      setNewCategoryName("");
      setIsCategoryModalOpen(false);
      await fetchCategories();
    } catch (err) {
      toast.error(err.message || "Failed to create category");
    } finally {
      setIsSavingCategory(false);
    }
  };

  const filteredCategories = useMemo(() => {
    const searchTerm = categorySearch.toLowerCase().trim();
    return categoryDetails.filter(category => (category.name || "").toLowerCase().includes(searchTerm));
  }, [categoryDetails, categorySearch]);

  const toggleSelectAllCategories = () => {
    const pageNames = filteredCategories.map((c) => c.name);
    const allSelected =
      pageNames.length > 0 &&
      pageNames.every((name) => selectedCategoryNames.includes(name));
    if (allSelected) {
      setSelectedCategoryNames(
        selectedCategoryNames.filter((name) => !pageNames.includes(name)),
      );
    } else {
      setSelectedCategoryNames(
        Array.from(new Set([...selectedCategoryNames, ...pageNames])),
      );
    }
  };

  const toggleSelectCategory = (name) => {
    setSelectedCategoryNames((prev) =>
      prev.includes(name)
        ? prev.filter((item) => item !== name)
        : [...prev, name],
    );
  };

  const handleDeleteCategory = (catName) => {
    return Swal.fire({
      title: `Delete Category "${catName}"?`,
      text: "Are you sure you want to remove this category? Parts linked to this category in catalog will not be deleted.",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: "Yes, Delete",
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          const res = await partsService.deleteCategory(catName);
          toast.success(res.message || `Category "${catName}" removed`);
          setSelectedCategoryNames((prev) =>
            prev.filter((name) => name !== catName),
          );
          await Promise.all([fetchCategories(), fetchParts()]);
        } catch (err) {
          toast.error(err.message || "Failed to remove category");
        }
      }
    });
  };

  const handleBulkDeleteCategories = () => {
    if (selectedCategoryNames.length === 0) return;
    return Swal.fire({
      title: `Delete ${selectedCategoryNames.length} Category(ies)?`,
      text: `Are you sure you want to remove the ${selectedCategoryNames.length} selected categories? Linked parts in catalog will remain intact.`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: `Yes, Delete (${selectedCategoryNames.length}) Categories`,
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          const res = await partsService.bulkDeleteCategories(
            selectedCategoryNames,
          );
          toast.success(
            res.message || `Deleted ${selectedCategoryNames.length} categories`,
          );
          setSelectedCategoryNames([]);
          await Promise.all([fetchCategories(), fetchParts()]);
        } catch (err) {
          toast.error(err.message || "Failed to delete categories");
        }
      }
    });
  };

  const toggleSelectAllCategoryItems = () => {
    const allSelected =
      categoryItems.length > 0 &&
      categoryItems.every((p) => selectedCategoryItemIds.has(p.id));
    if (allSelected) {
      setSelectedCategoryItemIds(new Set());
    } else {
      setSelectedCategoryItemIds(new Set(categoryItems.map((p) => p.id)));
    }
  };

  const toggleSelectCategoryItem = (id) => {
    setSelectedCategoryItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteCategoryItem = (part) => {
    return Swal.fire({
      titleText: `Delete "${partLabel(part)}"?`,
      text: [part.brand, part.part_code, "This will remove the part from the active catalog."].filter(Boolean).join(" · "),
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: "Yes, Delete",
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          await partsService.deletePart(part.id);
          toast.success(`"${partLabel(part)}" deleted from catalog`);
          setSelectedCategoryItemIds(new Set());
          await Promise.all([
            selectedCategoryName && fetchCategoryItems(selectedCategoryName),
            fetchCategories(),
            fetchParts(),
          ]);
        } catch (err) {
          toast.error(err.message || "Failed to delete part");
        }
      }
    });
  };

  const handleBulkDeleteCategoryItems = () => {
    if (selectedCategoryItemIds.size === 0) return;
    return Swal.fire({
      title: `Delete ${selectedCategoryItemIds.size} Item(s)?`,
      text: "Are you sure you want to delete the selected parts from inventory?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      cancelButtonColor: "#64748b",
      confirmButtonText: "Yes, Delete Items",
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          const ids = Array.from(selectedCategoryItemIds);
          await partsService.bulkDeleteParts(ids);
          toast.success(`Deleted ${ids.length} item(s)`);
          setSelectedCategoryItemIds(new Set());
          await Promise.all([
            fetchCategoryItems(selectedCategoryName || ""),
            fetchParts(),
            fetchCategories(),
          ]);
        } catch (err) {
          toast.error(err.message || "Failed to delete items");
        }
      }
    });
  };

  const handleOpenAdjust = (part) => {
    setSelectedPartForAdjust(part);
    setAdjustQuantity(0);
    setAdjustNotes("");
    setIsAdjustModalOpen(true);
  };

  const handleAdjustSubmit = async (e) => {
    e.preventDefault();
    if (!selectedPartForAdjust || adjustQuantity === 0) {
      toast.error("Please enter a non-zero quantity change");
      return;
    }
    try {
      await partsService.adjustStock(selectedPartForAdjust.id, {
        quantity_change: adjustQuantity,
        movement_type: adjustQuantity > 0 ? "PURCHASE" : "ADJUSTMENT",
        notes: adjustNotes,
      });
      toast.success("Inventory stock updated!");
      setIsAdjustModalOpen(false);
      await Promise.all([
        fetchParts(),
        fetchCategories(),
        selectedCategoryName && fetchCategoryItems(selectedCategoryName),
      ]);
    } catch (err) {
      toast.error(err.message || "Failed to adjust stock");
    }
  };

  const handleDeletePart = (part) => {
    return Swal.fire({
      titleText: `Delete "${partLabel(part)}"?`,
      text: [part.brand, part.part_code, "This will remove the part from the active catalog."].filter(Boolean).join(" · "),
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#ef4444",
      confirmButtonText: "Yes, Delete",
    }).then(async (result) => {
      if (result.isConfirmed) {
        try {
          await partsService.deletePart(part.id);
          toast.success("Part deleted from catalog");
          setSelectedCategoryItemIds(new Set());
          setSelectedIds(ids => ids.filter(id => id !== part.id));
          await Promise.all([fetchParts(), fetchCategories(), selectedCategoryName && fetchCategoryItems(selectedCategoryName)]);
        } catch (err) {
          toast.error(err.message);
        }
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[var(--spatial-text-title)] tracking-tight">
            Parts & Inventory
          </h2>
          <p className="text-xs text-[var(--spatial-text-muted)] mt-1">
            Manage replacement stock, wholesale costs, retail pricing, and
            threshold alerts
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canManage && !insideCategory && (
            <Button variant="outline" icon={Plus} onClick={() => setBatch(
              activeTab === "parts" ? { category: categoryFilter, brand: filters.brand } : {}
            )}>
              Add multiple items
            </Button>
          )}
          <Button
            variant="outline"
            icon={Layers}
            onClick={() => setIsCategoryModalOpen(true)}
            className="border-[var(--spatial-border)] hover:bg-[var(--spatial-bg-card-subtle)]"
          >
            Create Category
          </Button>
          <Button
            icon={Plus}
            onClick={openNewPart}
          >
            Add New Part
          </Button>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-2xl w-fit">
        <button
          type="button"
          onClick={() => {
            setActiveTab("categories");
            setSelectedIds([]);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === "categories"
              ? "bg-apple-blue text-white shadow-xs"
              : "text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30"
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Categories ({categories.length})</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setActiveTab("parts");
            setSelectedCategoryNames([]);
          }}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === "parts"
              ? "bg-apple-blue text-white shadow-xs"
              : "text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30"
          }`}
        >
          <Package className="w-4 h-4" />
          <span>Parts Catalog ({total})</span>
        </button>
      </div>

      {/* TAB 1: PARTS CATALOG */}
      {activeTab === "parts" && (
        <div className="space-y-6">
          {/* Filter and Search Bar */}
          <div className="spatial-card relative z-20 p-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 max-w-2xl">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search part name, code, model..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setSelectedIds([]);
                    setPage(1);
                  }}
                  className="w-full pl-8 pr-8 py-1.5 text-xs spatial-input rounded-xl"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch("");
                      setSelectedIds([]);
                      setPage(1);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] rounded-md transition-colors cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Spatial Date Filter */}
              <SpatialDateFilter
                preset={datePreset}
                startDate={startDate}
                endDate={endDate}
                onChange={handleDateFilterChange}
                align="right"
              />

              <div className="w-40 sm:w-44">
                <SpatialSelect
                  value={categoryFilter}
                  onChange={(val) => {
                    setCategoryFilter(val);
                    setFilters(emptyFilters);
                    setPage(1);
                    setSelectedIds([]);
                  }}
                  options={[
                    { value: "", label: "All Categories" },
                    ...categories.map((c) => ({ value: c, label: c })),
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-xs font-medium text-[var(--spatial-text-body)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={lowStockOnly}
                  onChange={(e) => {
                    setLowStockOnly(e.target.checked);
                    setPage(1);
                    setSelectedIds([]);
                  }}
                  className="w-4 h-4 text-amber-500 rounded accent-amber-500 cursor-pointer"
                />
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                  Low Stock Only
                </span>
              </label>
            </div>
          </div>

          <VariantFilters index={index} category={categoryFilter} filters={filters} change={(next) => {
            setFilters(next);
            setPage(1);
            setSelectedIds([]);
          }} />
          {/* Bulk Action Bar (when rows are selected) */}
          <BulkActionBar
            selectedCount={selectedIds.length}
            onClearSelection={() => setSelectedIds([])}
            onBulkDelete={handleBulkDelete}
            deleteLabel={`Delete (${selectedIds.length})`}
          />

          {/* Parts Table */}
          <Card
            title={`Inventory Catalog (${total})`}
            subtitle={`Showing page ${page} of ${Math.max(1, Math.ceil(total / pageSize))}`}
            bodyClassName="p-0"
          >
            {loading ? (
              <TableSkeleton
                rows={7}
                columns={7}
                showHeader={false}
                showPagination={false}
              />
            ) : parts.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No parts found"
                description="Try a different search or filter, or add a stock item."
                actionLabel="Add Stock Item"
                onAction={openNewPart}
              />
            ) : (
              <div className="spatial-tab-pane">
                <div className="overflow-x-auto table-scrollbar w-full pb-2">
                  <table className="w-full text-left text-xs min-w-[1100px]">
                    <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                      <tr>
                        <th className="w-10 px-4 py-3 text-center whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={
                              parts.length > 0 &&
                              parts.every((p) => selectedIds.includes(p.id))
                            }
                            onChange={toggleSelectAll}
                            aria-label="Select all on this page"
                            className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                          />
                        </th>
                        <th className="px-5 py-3 whitespace-nowrap">Code</th>
                        <th className="px-5 py-3 whitespace-nowrap">
                          Item Name
                        </th>
                        <th className="px-5 py-3 whitespace-nowrap">
                          Category
                        </th>
                        <th className="px-5 py-3 whitespace-nowrap">
                          Compatible Models
                        </th>
                        <th className="px-5 py-3 text-right whitespace-nowrap">
                          Cost
                        </th>
                        <th className="px-5 py-3 text-right whitespace-nowrap">
                          Price
                        </th>
                        <th className="px-5 py-3 text-center whitespace-nowrap">
                          Stock
                        </th>
                        <th className="px-5 py-3 text-center whitespace-nowrap">
                          Status
                        </th>
                        <th className="px-5 py-3 text-center whitespace-nowrap">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--spatial-border)]">
                      {parts.map((p) => {
                        const currentStock = Number(p.stock_quantity ?? p.quantity ?? 0);
                        const isLow = currentStock <= (p.minimum_stock ?? 2);
                        const isSelected = selectedIds.includes(p.id);
                        return (
                          <tr
                            key={p.id}
                            className={`hover:bg-[var(--spatial-bg-card-subtle)] transition-colors ${
                              isSelected ? "bg-apple-blue/8" : ""
                            }`}
                          >
                            <td
                              className="w-10 px-4 py-3.5 text-center whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleSelectRow(p.id)}
                                aria-label={`Select part ${p.name}`}
                                className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                              />
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <span className="font-mono font-semibold text-xs px-2 py-0.5 rounded-md bg-apple-blue/10 text-apple-blue border border-apple-blue/20">
                                {p.part_code}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 whitespace-nowrap">
                                <span className="font-semibold text-[var(--spatial-text-title)]">
                                  {p.name}
                                </span>
                                {p.part_number && (
                                  <span className="text-[11px] font-mono text-[var(--spatial-text-muted)] font-normal">
                                    ({p.part_number})
                                  </span>
                                )}
                                {p.serial_number && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                    SN: {p.serial_number}
                                  </span>
                                )}
                                {p.imei && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/20">
                                    IMEI: {p.imei}
                                  </span>
                                )}
                                <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-500 font-medium border border-blue-500/20">
                                  {p.warranty || "15 Days"}
                                </span>
                              </div>
                              <div className="text-[11px] text-[var(--spatial-text-muted)] mt-1">
                                {[p.brand, p.variant_color, p.variant_quality].filter(Boolean).join(" · ")}
                              </div>
                            </td>
                            <td className="px-5 py-3.5 text-[var(--spatial-text-body)] whitespace-nowrap">
                              {p.category}
                            </td>
                            <td
                              className="px-5 py-3.5 text-[var(--spatial-text-muted)] whitespace-nowrap max-w-xs truncate"
                              title={p.compatible_models || p.model_compatibility}
                            >
                              {p.compatible_models || p.model_compatibility || "—"}
                            </td>
                            <td className="px-5 py-3.5 text-right font-mono text-[var(--spatial-text-muted)] whitespace-nowrap">
                              ₹{Number(p.purchase_cost).toFixed(2)}
                            </td>
                            <td className="px-5 py-3.5 text-right font-mono font-bold text-[var(--spatial-text-title)] whitespace-nowrap">
                              ₹{Number(p.selling_price).toFixed(2)}
                            </td>
                            <td className="px-5 py-3.5 text-center font-mono font-bold whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-xs ${
                                  currentStock === 0
                                    ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                                    : isLow
                                      ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                                      : "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                }`}
                              >
                                {currentStock}
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-center whitespace-nowrap">
                              <Badge
                                status={
                                  currentStock > 0
                                    ? isLow
                                      ? "LOW_STOCK"
                                      : "ACTIVE"
                                    : "OUT_OF_STOCK"
                                }
                                size="sm"
                              />
                            </td>
                            <td
                              className="px-5 py-3.5 text-center whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex items-center justify-center gap-1.5">
                                {canManage && <HistoryButton part={p} show={setHistory} />}
                                <button
                                  type="button"
                                  onClick={() => handleOpenAdjust(p)}
                                  className="px-2.5 py-1 bg-[var(--spatial-bg-card-subtle)] hover:bg-[var(--spatial-bg-card-hover)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)] font-medium rounded-lg text-[11px] transition-all active:scale-95 cursor-pointer"
                                  title="Restock or adjust quantity"
                                >
                                  Adjust
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(p)}
                                  className="p-1.5 text-[var(--spatial-text-muted)] hover:text-apple-blue hover:bg-apple-blue/10 rounded-lg transition-all active:scale-90 cursor-pointer"
                                  title="Edit part details"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <Button
                                  variant="unstyled"
                                  type="button"
                                  onClick={() => handleDeletePart(p)}
                                  className="p-1.5 text-[var(--spatial-text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-all active:scale-90 cursor-pointer"
                                  title="Delete part"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Pagination Controls */}
                <SpatialPagination
                  currentPage={page}
                  pageSize={pageSize}
                  totalItems={total}
                  onPageChange={setPage}
                  onPageSizeChange={(newSize) => {
                    setPageSize(newSize);
                    setPage(1);
                  }}
                  pageSizeOptions={[10, 15, 20]}
                />
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: CATEGORIES (TABLE FORMAT) */}
      {activeTab === "categories" && (
        <div className="space-y-6">
          {/* Categories Search & Action Bar */}
          <div hidden={insideCategory} className="space-y-6">
            <div className="spatial-card relative z-20 p-3.5 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search category name..."
                  value={categorySearch}
                  onChange={(e) => setCategorySearch(e.target.value)}
                  className="w-full pl-8 pr-8 py-1.5 text-xs spatial-input rounded-xl"
                />
                {categorySearch && (
                  <button
                    type="button"
                    onClick={() => setCategorySearch("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] rounded-md transition-colors cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <Button
                icon={Plus}
                onClick={() => setIsCategoryModalOpen(true)}
                size="sm"
              >
                Add Category
              </Button>
            </div>

            {/* Bulk Action Bar for Categories */}
            <BulkActionBar
              selectedCount={selectedCategoryNames.length}
              onClearSelection={() => setSelectedCategoryNames([])}
              onBulkDelete={handleBulkDeleteCategories}
              deleteLabel={`Delete (${selectedCategoryNames.length})`}
            />

            {/* Category View Mode Toggle */}
            <div className="flex items-center justify-between gap-3 px-2 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase text-[var(--spatial-text-muted)] tracking-wider">
                  View:
                </span>
                <div className="inline-flex bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-xl px-0.5 py-0.5">
                  <button
                    type="button"
                    onClick={() => setCategoryViewMode("cards")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${categoryViewMode === "cards" ? "bg-apple-blue text-apple-blue dark:bg-[#0a84ff] dark:text-[#ffffff]" : "text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)]"}`}
                    title="Cards view"
                  >
                    Cards
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategoryViewMode("table")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${categoryViewMode === "table" ? "bg-apple-blue text-apple-blue dark:bg-[#0a84ff] dark:text-[#ffffff]" : "text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)]"}`}
                    title="Table view"
                  >
                    Table
                  </button>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <Badge
                  status={
                    filteredCategories.length > 0 ? "ACTIVE" : "OUT_OF_STOCK"
                  }
                  size="sm"
                />
                <span className="text-[10px] text-[var(--spatial-text-muted)]">
                  {filteredCategories.length} categor
                  {filteredCategories.length === 1 ? "y" : "ies"}
                </span>
              </div>
            </div>

          </div>
          {/* Categories Table Card */}
          <Card
            title={insideCategory ? undefined : `Categories Catalog (${filteredCategories.length})`}
            bodyClassName="p-0"
          >
            {loadingCategories ? (
              <TableSkeleton
                rows={6}
                columns={5}
                showHeader={false}
                showPagination={false}
              />
            ) : !insideCategory && filteredCategories.length === 0 ? (
              <EmptyState
                icon={Layers}
                title="No categories found"
                description={
                  categorySearch
                    ? `No categories match "${categorySearch}"`
                    : "Create your first custom category to organize inventory parts."
                }
                actionLabel="Create Category"
                onAction={() => setIsCategoryModalOpen(true)}
              />
            ) : (
              <div className="space-y-3">
                {/* Categories Cards View */}
                {categoryViewMode === "cards" && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                    {filteredCategories.map((cat) => {
                      const count = cat.count ?? 0;
                      const totalStock = cat.total_stock ?? 0;
                      const isCustom = cat.is_custom ?? false;
                      return (
                        <div
                          key={cat.name}
                          onClick={() => openCategory(cat.name)}
                          className="group cursor-pointer bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] rounded-2xl p-4 hover:border-apple-blue hover:shadow-md transition-all active:scale-[0.98] flex flex-col justify-between"
                        >
                          <div>
                            <div className="flex items-center justify-between mb-2.5">
                              <div className="w-9 h-9 rounded-xl bg-apple-blue/10 border border-apple-blue/20 flex items-center justify-center text-apple-blue shrink-0 group-hover:scale-105 transition-transform">
                                <Tag className="w-4 h-4" />
                              </div>
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded-full font-bold font-mono ${
                                  totalStock > 0
                                    ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                    : "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                                }`}
                              >
                                {totalStock} in stock
                              </span>
                            </div>
                            <div className="text-sm font-bold text-[var(--spatial-text-title)] truncate group-hover:text-apple-blue transition-colors">
                              {cat.name}
                            </div>
                            <div className="text-xs text-[var(--spatial-text-muted)] mt-0.5">
                              {count} {count === 1 ? "item type" : "item types"}
                            </div>
                          </div>

                          <div className="mt-3 pt-2.5 border-t border-[var(--spatial-border)] flex items-center justify-between text-xs">
                            <span className="text-[11px] font-semibold text-apple-blue group-hover:underline flex items-center gap-1">
                              <span>Open Items</span>
                              <span>&rarr;</span>
                            </span>
                            {isCustom && (
                              <Button
                                variant="unstyled"
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  return handleDeleteCategory(cat.name);
                                }}
                                className="p-1 text-[var(--spatial-text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-md transition-colors"
                                title={`Delete ${cat.name} category`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {/* Categories Items View */}
                {categoryViewMode === "items" && selectedCategoryName && (
                  <Card
                    title={`Items in "${selectedCategoryName}" (${categoryItemsTotal})`}
                    subtitle={`Showing page ${categoryItemsPage} of ${Math.max(1, Math.ceil(categoryItemsTotal / categoryItemsPageSize))} (${categoryItemsTotal} total items)`}
                    bodyClassName="p-0"
                  >
                    <div className="p-3 pb-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--spatial-border)]">
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCategoryViewMode("cards");
                            setSelectedCategoryName(null);
                            setCategoryItems([]);
                            setSelectedCategoryItemIds(new Set());
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-hover)] transition-colors cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" /> Back to
                          Categories
                        </button>
                        <div className="h-4 w-px bg-[var(--spatial-border)]" />
                        <span className="text-xs font-mono font-bold px-2.5 py-1 rounded-full bg-apple-blue/10 text-apple-blue border border-apple-blue/20">
                          {categoryDetails.find(
                            (d) => d.name === selectedCategoryName,
                          )?.total_stock ??
                            categoryItems.reduce(
                              (acc, p) =>
                                acc +
                                (Number(p.stock_quantity ?? p.quantity) || 0),
                              0,
                            )}{" "}
                          Total Stock
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && (
                          <Button size="sm" variant="outline" icon={Plus}
                            onClick={() => setBatch({ category: selectedCategoryName, brand: categoryFilters.brand })}>
                            Add multiple items
                          </Button>
                        )}
                        <Button
                          size="sm"
                          icon={Plus}
                          onClick={openNewPart}
                        >
                          Add Stock Item to {selectedCategoryName}
                        </Button>
                      </div>
                    </div>

                    <div className="p-3">
                      <VariantFilters index={index} category={selectedCategoryName} filters={categoryFilters}
                        change={(next) => {
                          setCategoryFilters(next);
                          setCategoryItemsPage(1);
                          setSelectedCategoryItemIds(new Set());
                        }}>
                        <input type="search" value={categoryFilters.search} placeholder="Search model, color or part"
                          aria-label="Search items in category"
                          className="w-full spatial-input px-3 py-2 text-xs"
                          onChange={e => {
                            setCategoryFilters({ ...categoryFilters, search: e.target.value });
                            setCategoryItemsPage(1);
                            setSelectedCategoryItemIds(new Set());
                          }} />
                      </VariantFilters>
                    </div>

                    {/* Bulk Action Bar for category items */}
                    <BulkActionBar
                      selectedCount={selectedCategoryItemIds.size}
                      onClearSelection={() =>
                        setSelectedCategoryItemIds(new Set())
                      }
                      onBulkDelete={handleBulkDeleteCategoryItems}
                      deleteLabel={`Delete Selected (${selectedCategoryItemIds.size})`}
                    />

                    {categoryItemsLoading ? (
                      <TableSkeleton
                        rows={5}
                        columns={7}
                        showHeader={true}
                        showPagination={false}
                      />
                    ) : !categoryItems.length && (categoryFilters.brand || categoryFilters.model || categoryFilters.search) ? (
                      <EmptyState icon={Package} title="No matching parts" description="Try a different brand or model."
                        actionLabel="Clear filters" onAction={() => { setCategoryFilters(emptyFilters); setCategoryItemsPage(1); setSelectedCategoryItemIds(new Set()); }} />
                    ) : categoryItems.length === 0 ? (
                      <EmptyState
                        icon={Package}
                        title={`No items in "${selectedCategoryName}"`}
                        description={`There are currently no inventory parts categorized under "${selectedCategoryName}".`}
                        actionLabel={`Add Stock Item to ${selectedCategoryName}`}
                        onAction={openNewPart}
                      />
                    ) : (
                      <div className="overflow-x-auto table-scrollbar w-full pb-2">
                        <table className="w-full text-left text-xs min-w-[750px]">
                          <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                            <tr>
                              <th className="w-10 px-4 py-3 text-center whitespace-nowrap">
                                <input
                                  type="checkbox"
                                  checked={
                                    categoryItems.length > 0 &&
                                    categoryItems.every((p) =>
                                      selectedCategoryItemIds.has(p.id),
                                    )
                                  }
                                  onChange={toggleSelectAllCategoryItems}
                                  aria-label="Select all items in category"
                                  className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                                />
                              </th>
                              <th className="px-5 py-3 whitespace-nowrap">
                                Item / Part Name
                              </th>
                              <th className="px-5 py-3 whitespace-nowrap">
                                Brand / Models
                              </th>
                              <th className="px-5 py-3 text-right whitespace-nowrap">
                                Cost Price
                              </th>
                              <th className="px-5 py-3 text-right whitespace-nowrap">
                                Selling Price
                              </th>
                              <th className="px-5 py-3 text-center whitespace-nowrap">
                                Stock Quantity
                              </th>
                              <th className="px-5 py-3 text-center whitespace-nowrap">
                                Status
                              </th>
                              <th className="px-5 py-3 text-center whitespace-nowrap">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--spatial-border)]">
                            {categoryItems.map((p) => {
                              const isSelected = selectedCategoryItemIds.has(
                                p.id,
                              );
                              const currentStock = Number(
                                p.stock_quantity ?? p.quantity ?? 0,
                              );
                              const isLow =
                                currentStock <= (p.minimum_stock ?? 2) &&
                                currentStock > 0;
                              return (
                                <tr
                                  key={p.id}
                                  className={`hover:bg-[var(--spatial-bg-card-subtle)] transition-colors ${
                                    isSelected ? "bg-apple-blue/8" : ""
                                  }`}
                                >
                                  <td className="w-10 px-4 py-3.5 text-center whitespace-nowrap">
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onChange={() =>
                                        toggleSelectCategoryItem(p.id)
                                      }
                                      aria-label={`Select ${p.name}`}
                                      className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                                    />
                                  </td>
                                  <td className="px-5 py-3.5 whitespace-nowrap">
                                    <div className="font-semibold text-[var(--spatial-text-title)]">
                                      {p.name}
                                    </div>
                                    {(p.variant_color || p.variant_quality) && (
                                      <div className="text-xs text-[var(--spatial-text-body)]">
                                        {[p.variant_color, p.variant_quality].filter(Boolean).join(" · ")}
                                      </div>
                                    )}
                                    {p.sku && (
                                      <div className="text-[10px] text-[var(--spatial-text-muted)] font-mono">
                                        SKU: {p.sku}
                                      </div>
                                    )}
                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                      {p.serial_number && (
                                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-purple-500/10 text-purple-400 border border-purple-500/20">
                                          SN: {p.serial_number}
                                        </span>
                                      )}
                                      {p.imei && (
                                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/20">
                                          IMEI: {p.imei}
                                        </span>
                                      )}
                                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-blue-500/10 text-blue-500 font-medium border border-blue-500/20">
                                        {p.warranty || "15 Days"}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-5 py-3.5 whitespace-nowrap text-[var(--spatial-text-muted)]">
                                    <div className="font-medium text-[var(--spatial-text-title)]">
                                      {p.brand || "—"}
                                    </div>
                                    {(p.compatible_models || p.model_compatibility) && (
                                      <div className="text-[11px] whitespace-normal break-words max-w-[220px]">
                                        {p.compatible_models || p.model_compatibility}
                                      </div>
                                    )}
                                  </td>
                                  <td className="px-5 py-3.5 text-right font-mono text-[var(--spatial-text-muted)] whitespace-nowrap">
                                    ₹{Number(p.purchase_cost || 0).toFixed(2)}
                                  </td>
                                  <td className="px-5 py-3.5 text-right font-mono font-bold text-[var(--spatial-text-title)] whitespace-nowrap">
                                    ₹{Number(p.selling_price || 0).toFixed(2)}
                                  </td>
                                  <td className="px-5 py-3.5 text-center font-mono font-bold whitespace-nowrap">
                                    <span
                                      className={`px-2.5 py-0.5 rounded-full text-xs ${
                                        currentStock === 0
                                          ? "bg-rose-500/15 text-rose-400 border border-rose-500/30"
                                          : isLow
                                            ? "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                                            : "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                      }`}
                                    >
                                      {currentStock}
                                    </span>
                                  </td>
                                  <td className="px-5 py-3.5 text-center whitespace-nowrap">
                                    <Badge
                                      status={
                                        currentStock > 0
                                          ? isLow
                                            ? "LOW_STOCK"
                                            : "ACTIVE"
                                          : "OUT_OF_STOCK"
                                      }
                                      size="sm"
                                    />
                                  </td>
                                  <td
                                    className="px-5 py-3.5 text-center whitespace-nowrap"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <div className="flex items-center justify-center gap-1.5">
                                      {canManage && <HistoryButton part={p} show={setHistory} />}
                                      <button
                                        type="button"
                                        onClick={() => handleOpenAdjust(p)}
                                        className="px-2.5 py-1 bg-[var(--spatial-bg-card-subtle)] hover:bg-[var(--spatial-bg-card-hover)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)] font-medium rounded-lg text-[11px] transition-all active:scale-95 cursor-pointer"
                                        title="Restock or adjust quantity"
                                      >
                                        Adjust
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEdit(p)}
                                        className="p-1.5 text-[var(--spatial-text-muted)] hover:text-apple-blue hover:bg-apple-blue/10 rounded-lg transition-all active:scale-90 cursor-pointer"
                                        title="Edit part details"
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </button>
                                      <Button
                                        variant="unstyled"
                                        type="button"
                                        onClick={() =>
                                          handleDeleteCategoryItem(p)
                                        }
                                        className="p-1.5 text-[var(--spatial-text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-lg transition-all active:scale-90 cursor-pointer"
                                        title="Delete part from inventory"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </Button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Pagination Controls for Category Items */}
                    {categoryItemsTotal > 0 && (
                      <SpatialPagination
                        currentPage={categoryItemsPage}
                        pageSize={categoryItemsPageSize}
                        totalItems={categoryItemsTotal}
                        onPageChange={handleCategoryItemsPageChange}
                        onPageSizeChange={handleCategoryItemsPageSizeChange}
                        pageSizeOptions={[10, 15, 20]}
                      />
                    )}
                  </Card>
                )}
                {/* Categories Table View */}
                {categoryViewMode === "table" && (
                  <div className="overflow-x-auto table-scrollbar w-full pb-2">
                    <table className="w-full text-left text-xs min-w-[700px]">
                      <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                        <tr>
                          <th className="w-10 px-4 py-3 text-center whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={
                                filteredCategories.length > 0 &&
                                filteredCategories.every((c) =>
                                  selectedCategoryNames.includes(c.name),
                                )
                              }
                              onChange={toggleSelectAllCategories}
                              aria-label="Select all categories on this page"
                              className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                            />
                          </th>
                          <th className="px-5 py-3 whitespace-nowrap">
                            Category Name
                          </th>
                          <th className="px-5 py-3 text-center whitespace-nowrap">
                            Linked Parts in Catalog
                          </th>
                          <th className="px-5 py-3 text-center whitespace-nowrap">
                            Classification
                          </th>
                          <th className="px-5 py-3 text-center whitespace-nowrap">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--spatial-border)]">
                        {filteredCategories.map((cat) => {
                          const isSelected = selectedCategoryNames.includes(
                            cat.name,
                          );
                          return (
                            <tr
                              key={cat.name}
                              className={`hover:bg-[var(--spatial-bg-card-subtle)] transition-colors ${
                                isSelected ? "bg-apple-blue/8" : ""
                              }`}
                            >
                              <td className="w-10 px-4 py-3.5 text-center whitespace-nowrap">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onChange={() =>
                                    toggleSelectCategory(cat.name)
                                  }
                                  aria-label={`Select category ${cat.name}`}
                                  className="w-4 h-4 rounded text-apple-blue cursor-pointer accent-apple-blue"
                                />
                              </td>
                              <td className="px-5 py-3.5 whitespace-nowrap">
                                <div className="flex items-center gap-2.5 font-semibold text-[var(--spatial-text-title)]">
                                  <div className="w-7 h-7 rounded-lg bg-apple-blue/10 border border-apple-blue/20 flex items-center justify-center text-apple-blue shrink-0">
                                    <Tag className="w-3.5 h-3.5" />
                                  </div>
                                  <button type="button" className="text-sm font-semibold hover:text-apple-blue"
                                    onClick={() => openCategory(cat.name)}>
                                    {cat.name}
                                  </button>
                                </div>
                              </td>
                              <td className="px-5 py-3.5 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCategoryFilter(cat.name);
                                    setFilters(emptyFilters);
                                    setSearch("");
                                    setPage(1);
                                    setSelectedIds([]);
                                    setActiveTab("parts");
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)] hover:border-apple-blue hover:text-apple-blue transition-colors cursor-pointer"
                                  title={`View all ${cat.name} parts in catalog`}
                                >
                                  <Package className="w-3.5 h-3.5 text-[var(--spatial-text-muted)]" />
                                  <span>
                                    {cat.count} part{cat.count === 1 ? "" : "s"}
                                  </span>
                                </button>
                              </td>
                              <td className="px-5 py-3.5 text-center whitespace-nowrap">
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                    cat.is_custom
                                      ? "bg-purple-500/15 text-purple-400 border border-purple-500/30"
                                      : "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                                  }`}
                                >
                                  {cat.is_custom
                                    ? "Custom Category"
                                    : "Standard Default"}
                                </span>
                              </td>
                              <td className="px-5 py-3.5 text-center whitespace-nowrap">
                                <Button
                                  variant="unstyled"
                                  type="button"
                                  onClick={() => handleDeleteCategory(cat.name)}
                                  className="p-1.5 text-rose-500 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center"
                                  title={`Delete "${cat.name}" category`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {batch && (
        <StockBatch categories={categories} index={index} initialCategory={batch.category} initialBrand={batch.brand}
          onClose={() => setBatch(null)}
          onSaved={async () => {
            await Promise.all([fetchParts(), fetchCategories(), selectedCategoryName && fetchCategoryItems(selectedCategoryName)]);
            setBatch(null);
          }} />
      )}
      {history && <StockHistory data={history} onClose={() => setHistory(null)} />}

      {/* Add Part Modal */}
      <Modal
        isOpen={isAddModalOpen}
        onClose={() => {
          setIsAddModalOpen(false);
          setEditingPart(null);
          setHasImei(false);
        }}
        title={editingPart ? "Edit Stock Item" : "Add Stock Item"}
        subtitle={
          editingPart
            ? `Update details for ${partLabel(editingPart)}`
            : "Register part in inventory catalog"
        }
      >
        <SubmitForm onSubmit={handleSubmit(onAddSubmit)} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Item Name *
            </label>
            <input
              type="text"
              placeholder="e.g. OLED Display Assembly (OEM)"
              {...register("name")}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
            {errors.name && (
              <p className="text-[11px] text-rose-500 mt-1">
                {errors.name.message}
              </p>
            )}
          </div>

          {/* Serial Number & Conditional IMEI Section */}
          <div className="space-y-3 pt-2.5">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Serial Number
              </label>
              <input
                type="text"
                placeholder="e.g. SN1234567890 or Batch/Serial No."
                {...register("serial_number")}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-[var(--spatial-text-title)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hasImei}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setHasImei(checked);
                    if (!checked) {
                      setValue("imei", "");
                    }
                  }}
                  className="w-4 h-4 text-apple-blue rounded accent-apple-blue cursor-pointer"
                />
                <span>Add IMEI Number (Phone / Cellular Device)</span>
              </label>

              {hasImei && (
                <div className="pt-1">
                  <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                    IMEI Number
                  </label>
                  <input
                    type="text"
                    maxLength={18}
                    placeholder="e.g. 358901234567890 (15-digit IMEI)"
                    {...register("imei")}
                    className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono tracking-wider"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase">
                  Category
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setIsCreatingCategoryInline(!isCreatingCategoryInline);
                    if (!isCreatingCategoryInline) {
                      setInlineCategoryInput("");
                    }
                  }}
                  className="text-[11px] font-semibold text-apple-blue hover:underline cursor-pointer flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" />
                  <span>
                    {isCreatingCategoryInline
                      ? "Select Existing"
                      : "Create Category"}
                  </span>
                </button>
              </div>

              {isCreatingCategoryInline ? (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="e.g. Back Glass, Touch IC..."
                      value={inlineCategoryInput}
                      onChange={(e) => {
                        setInlineCategoryInput(e.target.value);
                        setValue("category", e.target.value, {
                          shouldValidate: true,
                        });
                      }}
                      className="w-full px-3 py-1.5 spatial-input rounded-xl text-xs"
                      autoFocus
                    />
                    <Button
                      loadingText="Saving…"
                      type="button"
                      size="sm"
                      onClick={async () => {
                        const clean = inlineCategoryInput.trim();
                        if (!clean) {
                          toast.error("Enter category name");
                          return;
                        }
                        try {
                          await partsService.createCategory(clean);
                          setCategories((prev) =>
                            Array.from(new Set([...prev, clean])).sort(),
                          );
                          setValue("category", clean, { shouldValidate: true });
                          toast.success(`Category "${clean}" added!`);
                          setIsCreatingCategoryInline(false);
                        } catch (err) {
                          toast.error(err.message || "Failed to add category");
                        }
                      }}
                      disabled={!inlineCategoryInput.trim()}
                    >
                      Save
                    </Button>
                  </div>
                  <p className="text-[10px] text-[var(--spatial-text-muted)]">
                    Type custom category name to assign to this part
                  </p>
                </div>
              ) : (
                <SpatialSelect portal
                  value={watch("category") || "Screen / Display"}
                  onChange={(val) => {
                    if (val === "__CREATE_NEW__") {
                      setIsCreatingCategoryInline(true);
                      setInlineCategoryInput("");
                    } else {
                      setValue("category", val, { shouldValidate: true });
                    }
                  }}
                  options={[
                    ...categories.map((c) => ({ value: c, label: c })),
                    { value: "__CREATE_NEW__", label: "+ Create Category..." },
                  ]}
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Brand
              </label>
              {stockInput("brand", "Brand", "e.g. Apple / Samsung", 100)}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Color (optional)
              </label>
              <input maxLength={60} placeholder="e.g. Black" {...register("variant_color")}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs" />
            </div>
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">Quality (optional)</label>
              {stockInput("variant_quality", "Quality", "e.g. Original", 60)}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Purchase Cost (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_CURRENCY_AMOUNT}
                {...numberInputProps()}
                {...register("purchase_cost", { valueAsNumber: true })}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Selling Price (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={MAX_CURRENCY_AMOUNT}
                {...numberInputProps()}
                {...register("selling_price", { valueAsNumber: true })}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono font-bold tabular-nums"
              />
              {errors.selling_price && (
                <p className="text-[11px] text-rose-500 mt-1">
                  {errors.selling_price.message}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Initial Stock Qty
              </label>
              <input
                type="number"
                min="0"
                max={MAX_QUANTITY}
                {...numberInputProps({ allowDecimal: false })}
                {...register("stock_quantity", { valueAsNumber: true })}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Minimum Stock Alert
              </label>
              <input
                type="number"
                min="0"
                max={MAX_QUANTITY}
                {...numberInputProps({ allowDecimal: false })}
                {...register("minimum_stock", { valueAsNumber: true })}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Compatible Models
              </label>
              {stockInput("compatible_models", "Compatible models", "e.g. iPhone 14 Pro, iPhone 14 Pro Max")}
              <p className="mt-1 text-[11px] text-[var(--spatial-text-muted)]">
                Separate models with commas for shared stock, or enter Universal.
              </p>
            </div>
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Warranty
              </label>
              {stockInput("warranty", "Warranty", "e.g. 15 Days, 6 Months, No Warranty...")}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--spatial-border)]">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsAddModalOpen(false);
                setEditingPart(null);
              }}
            >
              Cancel
            </Button>
            <Button loadingText="Saving…" type="submit" size="sm">
              {editingPart ? "Update Part" : "Save Part"}
            </Button>
          </div>
        </SubmitForm>
      </Modal>

      {/* Adjust Stock Modal */}
      <Modal
        isOpen={isAdjustModalOpen}
        onClose={() => setIsAdjustModalOpen(false)}
        title="Adjust Inventory Stock"
        subtitle={
          selectedPartForAdjust
            ? `${partLabel(selectedPartForAdjust)} (Current Stock: ${selectedPartForAdjust.stock_quantity ?? selectedPartForAdjust.quantity ?? 0})`
            : ""
        }
      >
        <SubmitForm onSubmit={handleAdjustSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Quantity Change (+ to add, - to deduct) *
            </label>
            <input
              type="number"
              required
              min={-MAX_QUANTITY}
              max={MAX_QUANTITY}
              {...numberInputProps({
                allowDecimal: false,
                allowNegative: true,
              })}
              value={adjustQuantity}
              onChange={(e) =>
                setAdjustQuantity(parseInt(e.target.value, 10) || 0)
              }
              className="w-full px-3 py-2.5 spatial-input rounded-xl text-base font-bold font-mono text-center tabular-nums"
            />
            <p className="text-[11px] text-[var(--spatial-text-muted)] mt-1.5 text-center">
              New stock will be:{" "}
              <strong className="text-[var(--spatial-text-title)] font-mono tabular-nums font-bold">
                {Number(selectedPartForAdjust?.stock_quantity ?? selectedPartForAdjust?.quantity ?? 0) + adjustQuantity}
              </strong>
            </p>
          </div>

          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Reason / Notes
            </label>
            <input
              type="text"
              placeholder="e.g. Supplier delivery invoice #481 or damaged component write-off"
              value={adjustNotes}
              onChange={(e) => setAdjustNotes(e.target.value)}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--spatial-border)]">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsAdjustModalOpen(false)}
            >
              Cancel
            </Button>
            <Button loadingText="Updating…" type="submit" size="sm">
              Update Stock
            </Button>
          </div>
        </SubmitForm>
      </Modal>

      {/* Create Category Modal */}
      <Modal
        isOpen={isCategoryModalOpen}
        onClose={() => {
          setIsCategoryModalOpen(false);
          setNewCategoryName("");
        }}
        title="Create Category"
        subtitle="Add a new category to organize inventory and replacement parts"
      >
        <SubmitForm onSubmit={handleCreateCategory} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1.5">
              Category Name *
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="e.g. Screen / Display, Camera Lens, Back Glass..."
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                autoFocus
                required
              />
              <Button
                loadingText="Creating…"
                type="submit"
                icon={Plus}
                loading={isSavingCategory}
                disabled={!newCategoryName.trim()}
              >
                Create
              </Button>
            </div>
            <p className="text-[11px] text-[var(--spatial-text-muted)] mt-1.5">
              Newly created categories will be available in parts creation,
              edit, and filter menus.
            </p>
          </div>

          <div className="pt-3 border-t border-[var(--spatial-border)]">
            <label className="block text-xs font-bold text-[var(--spatial-text-muted)] uppercase mb-2">
              Available Categories ({categories.length})
            </label>
            <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto p-2.5 bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-xl">
              {categories.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--spatial-card-bg)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)]"
                >
                  <Tag className="w-3 h-3 text-apple-blue" />
                  <span>{cat}</span>
                </span>
              ))}
            </div>
          </div>
        </SubmitForm>
      </Modal>
    </div>
  );
};
