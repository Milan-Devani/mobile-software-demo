import { getShopDetails } from '../../utils/shopProfile';
import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  Plus,
  Trash2,
  Printer,
  Save,
  Receipt,
  ArrowLeft,
  FileText,
} from "lucide-react";
import toast from "react-hot-toast";
import {
  Card,
  FormSkeleton,
} from "../../components/common/Card";
import { Button } from "../../components/common/Button";
import { SpatialSelect } from "../../components/common/SpatialSelect";
import { SpatialWarrantyInput } from "../../components/common/SpatialWarrantyInput";
import { SpatialPartsPicker } from "../../components/common/SpatialPartsPicker";
import { customerService } from "../../services/customerService";
import {
  DateOfBirthField,
  isValidDateOfBirth,
  DATE_OF_BIRTH_ERROR,
} from "../../components/customers/DateOfBirthField";
import { partLabel } from "../../utils/partVariants";
import { partsService } from "../../services/partsService";
import { settingsService } from "../../services/settingsService";
import { salesService } from "../../services/salesService";
import { SameToSameBillPrintable } from "../../components/sales/SameToSameBillPrintable";
import { formatIndianCurrency, formatInvoiceDate } from "../../utils/billFormatters";
import {
  MAX_CURRENCY_AMOUNT,
  PHONE_NUMBER_LENGTH,
  limitNumberValue,
  numberInputProps,
  sanitizePhoneNumber,
} from "../../utils/numberInput";

// A line item's calculated Total (Qty × Price) may contain up to seven digits.
const MAX_LINE_TOTAL = MAX_CURRENCY_AMOUNT;

export const SalesInvoiceCreate = () => {
  const navigate = useNavigate();
  const [loadingInit, setLoadingInit] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Shop & Inventory
  const [shopProfile, setShopProfile] = useState(null);
  const [availableParts, setAvailableParts] = useState([]);
  const [customers, setCustomers] = useState([]);

  // Customer state (Same like Create Repair Job Sheet)
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [placeOfSupply, setPlaceOfSupply] = useState("Gujarat");
  const [customerGstin, setCustomerGstin] = useState("");

  // Quick New Customer Inline Registration + Live Phone Match State (Same like Create Repair Job Sheet)
  const [custErrors, setCustErrors] = useState({});
  const [isMatchDropdownOpen, setIsMatchDropdownOpen] = useState(false);
  const phoneLookupRef = useRef(null);
  const [newCustName, setNewCustName] = useState("");
  const [newCustUserType, setNewCustUserType] = useState("End User");
  const [newCustPhone, setNewCustPhone] = useState("");
  const [newCustEmail, setNewCustEmail] = useState("");
  const [newCustWhatsapp, setNewCustWhatsapp] = useState("");
  const [newCustSameAsPhone, setNewCustSameAsPhone] = useState(true);
  const [newCustHasAltPhone, setNewCustHasAltPhone] = useState(false);
  const [newCustAltPhone, setNewCustAltPhone] = useState("");
  const [newCustAltWhatsapp, setNewCustAltWhatsapp] = useState("");
  const [newCustAddress, setNewCustAddress] = useState("");
  const [newCustCity, setNewCustCity] = useState("");
  const [newCustState, setNewCustState] = useState("");
  const [newCustPostalCode, setNewCustPostalCode] = useState("");
  const [newCustDob, setNewCustDob] = useState("");
  const [newCustNotes, setNewCustNotes] = useState("");
  const [isCreatingCustomer, setIsCreatingCustomer] = useState(false);

  // Bill Meta
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(
    () => new Date().toISOString().split("T")[0],
  );
  const [paymentMode, setPaymentMode] = useState("CASH");

  // Discount Card (Same like Prepare Repair Estimate: AMOUNT vs PERCENTAGE)
  const [discountType, setDiscountType] = useState("AMOUNT"); // 'AMOUNT' or 'PERCENTAGE'
  const [discountValue, setDiscountValue] = useState(0);

  // GST / Tax Toggle & Rate Control (Same like Prepare Repair Estimate)
  const [applyTax, setApplyTax] = useState(false);
  const [gstType, setGstType] = useState("IGST"); // 'IGST' or 'CGST_SGST'
  const [taxRate, setTaxRate] = useState(18);

  // Products & Items for Sale (Initially empty)
  const [items, setItems] = useState([
    {
      id: "item-1",
      item_name: "",
      description: "",
      warranty: "",
      hsn: "8517",
      quantity: 1,
      unit: "NOS",
      unit_price: "",
      part_id: null,
    },
  ]);

  // Modal to show the "Same to Same" printable bill on Save & Print
  const [savedBillData, setSavedBillData] = useState(null);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);

  // Lock body scroll and listen for Escape when invoice preview modal is open
  useEffect(() => {
    if (isPrintModalOpen) {
      document.body.classList.add('print-modal-active');
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
      const handleKeyDown = (e) => {
        if (e.key === "Escape") {
          setIsPrintModalOpen(false);
          navigate("/sales");
        }
      };
      window.addEventListener("keydown", handleKeyDown);
      return () => {
        document.body.classList.remove('print-modal-active');
        document.body.style.overflow = originalOverflow;
        window.removeEventListener("keydown", handleKeyDown);
      };
    }
  }, [isPrintModalOpen, navigate]);

  // 1. Initial Load
  useEffect(() => {
    const loadInit = async () => {
      try {
        setLoadingInit(true);
        const [settingsRes, nextNoRes, partsRes, custRes] =
          await Promise.allSettled([
            settingsService.getSettings(),
            salesService.getNextInvoiceNumber(),
            partsService.getParts({ limit: 1 }),
            customerService.getCustomers({ limit: 200 }),
          ]);

        if (settingsRes.status === "fulfilled") {
          const shop = settingsRes.value?.shop || settingsRes.value?.data?.shop;
          if (shop) setShopProfile(shop);
        }
        if (nextNoRes.status === "fulfilled" && nextNoRes.value?.data) {
          setInvoiceNumber(nextNoRes.value.data.fullNumber || "");
        }
        if (partsRes.status === "fulfilled" && partsRes.value) {
          const list = Array.isArray(partsRes.value)
            ? partsRes.value
            : partsRes.value.parts || [];
          setAvailableParts(list);
        }
        if (custRes.status === "fulfilled" && custRes.value) {
          const custList = Array.isArray(custRes.value)
            ? custRes.value
            : custRes.value.customers || [];
          setCustomers(custList);
          // Left unselected initially so user can choose or enter customer
        }
      } catch (err) {
        console.error("Failed to init billing engine:", err);
      } finally {
        setLoadingInit(false);
      }
    };

    loadInit();
  }, []);

  const matchesCustomerPhone = (customer, digits) => {
    const primary = String(customer.phone || "").replace(/\D/g, "");
    const alt = String(customer.alternate_phone || "").replace(/\D/g, "");
    return primary.includes(digits) || alt.includes(digits);
  };

  const selectedCustomerObj = customers.find(
    (c) => c.id === selectedCustomerId,
  );

  // Derived effective customer fields (selected customer OR inline walk-in fields)
  const customerName = selectedCustomerObj
    ? selectedCustomerObj.full_name || ""
    : newCustName;
  const customerPhone = selectedCustomerObj
    ? sanitizePhoneNumber(selectedCustomerObj.phone) ||
      selectedCustomerObj.phone ||
      ""
    : newCustPhone;
  const customerEmail = selectedCustomerObj
    ? selectedCustomerObj.email || ""
    : newCustEmail;
  const customerAddress = selectedCustomerObj
    ? selectedCustomerObj.address || ""
    : [newCustAddress, newCustCity, newCustState, newCustPostalCode]
        .map((part) => String(part || "").trim())
        .filter(Boolean)
        .join(", ");

  // Live existing-customer phone lookup while typing Primary Phone inline
  const matchedCustomers = useMemo(() => {
    const digits = sanitizePhoneNumber(newCustPhone);
    if (digits.length < 3) return [];
    return customers
      .filter((c) => matchesCustomerPhone(c, digits))
      .slice(0, 5);
  }, [newCustPhone, customers]);

  // Close phone match dropdown on outside click or Escape key
  useEffect(() => {
    const handlePointerDown = (event) => {
      if (
        phoneLookupRef.current &&
        !phoneLookupRef.current.contains(event.target)
      ) {
        setIsMatchDropdownOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        setIsMatchDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const scrollToCustomerError = (fieldKey) => {
    if (!fieldKey) return;
    requestAnimationFrame(() => {
      const target = document.querySelector(
        `[data-cust-error-field="${fieldKey}"]`,
      );
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
        const focusable = target.querySelector("input, textarea, select, button");
        if (focusable && typeof focusable.focus === "function") {
          focusable.focus({ preventScroll: true });
        }
      }
    });
  };

  const resetInlineCustomerForm = () => {
    setNewCustName("");
    setNewCustUserType("End User");
    setNewCustPhone("");
    setNewCustEmail("");
    setNewCustWhatsapp("");
    setNewCustSameAsPhone(true);
    setNewCustHasAltPhone(false);
    setNewCustAltPhone("");
    setNewCustAltWhatsapp("");
    setNewCustAddress("");
    setNewCustCity("");
    setNewCustState("");
    setNewCustPostalCode("");
    setNewCustDob("");
    setNewCustNotes("");
    setCustErrors({});
    setIsMatchDropdownOpen(false);
  };

  const handleSelectExistingCustomer = (custId) => {
    setSelectedCustomerId(custId || "");
    setCustErrors({});
    setIsMatchDropdownOpen(false);
  };

  const handleSelectMatchedCustomer = (c) => {
    const cleanPhone = sanitizePhoneNumber(c.phone);
    const cleanWp = sanitizePhoneNumber(c.whatsapp_number || c.phone);
    const sameWp =
      !c.whatsapp_number ||
      sanitizePhoneNumber(c.whatsapp_number) === cleanPhone;

    setSelectedCustomerId(c.id);

    setNewCustName(c.full_name || "");
    setNewCustUserType(c.user_type || "End User");
    setNewCustPhone(cleanPhone);
    setNewCustEmail(c.email || "");
    setNewCustSameAsPhone(sameWp);
    setNewCustWhatsapp(cleanWp || cleanPhone);
    setNewCustHasAltPhone(Boolean(c.alternate_phone || c.alternate_whatsapp));
    setNewCustAltPhone(sanitizePhoneNumber(c.alternate_phone));
    setNewCustAltWhatsapp(
      sanitizePhoneNumber(c.alternate_whatsapp || c.alternate_phone),
    );
    setNewCustAddress(c.address || "");
    setNewCustCity(c.city || "");
    setNewCustState(c.state || "");
    setNewCustPostalCode(c.postal_code || "");
    setNewCustDob(
      c.date_of_birth ? String(c.date_of_birth).slice(0, 10) : "",
    );
    setNewCustNotes(c.notes || "");
    setCustErrors({});
    setIsMatchDropdownOpen(false);
    toast.success(`Selected existing customer: ${c.full_name}`);
  };

  // Handle Inline Quick Customer Registration ("Register & Select")
  const handleQuickCustomerCreate = async (e) => {
    if (e && typeof e.preventDefault === "function") e.preventDefault();

    const errorsFound = {};
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!newCustName.trim()) {
      errorsFound.full_name = "Full name is required.";
    }
    if (newCustPhone.length !== PHONE_NUMBER_LENGTH) {
      errorsFound.phone = `Enter a valid ${PHONE_NUMBER_LENGTH}-digit phone number.`;
    }
    if (!newCustEmail.trim()) {
      errorsFound.email = "Email address (Mail ID) is required.";
    } else if (!emailRegex.test(newCustEmail.trim())) {
      errorsFound.email = "Please enter a valid email address.";
    }
    if (!newCustSameAsPhone && newCustWhatsapp.length !== PHONE_NUMBER_LENGTH) {
      errorsFound.whatsapp_number = `Enter a ${PHONE_NUMBER_LENGTH}-digit WhatsApp number or mark same as phone.`;
    }
    if (!isValidDateOfBirth(newCustDob)) {
      errorsFound.date_of_birth = DATE_OF_BIRTH_ERROR;
    }

    if (Object.keys(errorsFound).length > 0) {
      setCustErrors(errorsFound);
      const firstKey = Object.keys(errorsFound)[0];
      toast.error(errorsFound[firstKey]);
      scrollToCustomerError(firstKey);
      return;
    }

    setCustErrors({});

    try {
      setIsCreatingCustomer(true);
      const created = await customerService.createCustomer({
        full_name: newCustName.trim(),
        gender: "male",
        user_type: newCustUserType,
        phone: newCustPhone.trim(),
        email: newCustEmail.trim(),
        whatsapp_number: newCustSameAsPhone
          ? newCustPhone.trim()
          : newCustWhatsapp.trim() || newCustPhone.trim(),
        alternate_phone: newCustHasAltPhone ? newCustAltPhone.trim() : "",
        alternate_whatsapp: newCustHasAltPhone ? newCustAltWhatsapp.trim() : "",
        address: newCustAddress.trim() || "",
        city: newCustCity.trim() || "",
        state: newCustState.trim() || "",
        postal_code: newCustPostalCode.trim() || "",
        notes: newCustNotes.trim() || "Created from Sales Billing",
        date_of_birth: newCustDob || null,
      });

      toast.success(`Customer "${created.full_name}" registered & selected!`);
      setCustomers((prev) => [created, ...prev]);
      setSelectedCustomerId(created.id);
      resetInlineCustomerForm();
    } catch (err) {
      toast.error(err.message || "Failed to create customer");
    } finally {
      setIsCreatingCustomer(false);
    }
  };

  // Line Items Helper functions (Same like Prepare Repair Estimate)
  const handleAddEstimateItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}`,
        item_name: "",
        description: "",
        warranty: "",
        hsn: "8517",
        quantity: 1,
        unit: "NOS",
        unit_price: "",
        part_id: null,
      },
    ]);
  };

  const handleUpdateItem = (index, field, value) => {
    setItems((prev) => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
  };

  const handleItemNumberChange = (index, field, value) => {
    // Let the field be cleared while editing; its existing defaults still apply
    // when totals are calculated or the bill is saved.
    if (value === "") {
      handleUpdateItem(index, field, value);
      return;
    }

    const enteredValue = Number(value);
    if (!Number.isFinite(enteredValue)) return;

    const currentItem = items[index];
    const currentQty = Math.max(1, parseInt(currentItem.quantity, 10) || 1);
    const currentPrice = Math.max(0, parseFloat(currentItem.unit_price) || 0);

    if (field === "quantity") {
      const maximumQuantity = currentPrice > 0
        ? Math.max(1, Math.floor(MAX_LINE_TOTAL / currentPrice))
        : Math.floor(MAX_LINE_TOTAL);
      handleUpdateItem(
        index,
        field,
        Math.min(Math.max(1, Math.floor(enteredValue)), maximumQuantity),
      );
      return;
    }

    const maximumPrice = MAX_LINE_TOTAL / currentQty;
    handleUpdateItem(index, field, Math.min(Math.max(0, enteredValue), maximumPrice));
  };

  const handleRemoveEstimateItem = (index) => {
    if (items.length <= 1) {
      toast.error("Bill must have at least one item");
      return;
    }
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  // Add Item from Inventory
  const handleSelectFromInventoryPart = (part) => {
    if (!part) return;

    const availableStock = Number(part.stock_quantity ?? part.quantity ?? 0);
    if (availableStock <= 0) {
      toast.error(`"${partLabel(part)}" is out of stock. Available: ${availableStock}`);
      return;
    }

    // Check if this part is already in the bill and calculate total needed quantity
    const existingQty = items
      .filter(it => it.part_id === part.id)
      .reduce((sum, it) => sum + Math.max(1, parseInt(it.quantity, 10) || 1), 0);
    const newQty = existingQty + 1;

    if (newQty > availableStock) {
      toast.error(
        `Not enough stock for "${partLabel(part)}". Available: ${availableStock}, Already in bill: ${existingQty}, Requested: ${newQty}`
      );
      return;
    }

    setAvailableParts(prev => [...prev.filter(p => p.id !== part.id), part]);
    setItems((prev) => {
      // Check if last row is empty, fill it
      const lastIdx = prev.length - 1;
      const newItem = {
        id: `part-${Date.now()}`,
        item_name: partLabel(part),
        description: [
          part.imei ? `IMEI: ${part.imei}` : "",
          part.serial_number ? `SN: ${part.serial_number}` : "",
          part.brand ? `Brand: ${part.brand}` : "",
        ].filter(Boolean).join(" | "),
        warranty: part.warranty || "90 Days",
        hsn: "8517",
        quantity: 1,
        unit: "NOS",
        unit_price: Math.min(
          Math.max(0, parseFloat(part.selling_price) || 0),
          MAX_LINE_TOTAL,
        ),
        part_id: part.id,
      };

      if (
        lastIdx >= 0 &&
        !prev[lastIdx].item_name &&
        (!prev[lastIdx].unit_price || prev[lastIdx].unit_price === "")
      ) {
        const copy = [...prev];
        copy[lastIdx] = newItem;
        return copy;
      }
      return [...prev, newItem];
    });

    toast.success(`Added "${partLabel(part)}" from inventory!`);
  };

  // Totals Calculations
  const rawSubtotal = items.reduce((sum, it) => {
    const q = Math.max(1, parseInt(it.quantity, 10) || 1);
    const p = Math.max(0, parseFloat(it.unit_price) || 0);
    return sum + q * p;
  }, 0);

  const numDiscountVal = Math.max(0, parseFloat(discountValue) || 0);
  let discountAmount = 0;
  if (discountType === "PERCENTAGE") {
    discountAmount =
      Math.round(((rawSubtotal * numDiscountVal) / 100) * 100) / 100;
  } else {
    discountAmount = Math.min(rawSubtotal, numDiscountVal);
  }

  const taxableAmount = Math.max(0, rawSubtotal - discountAmount);
  const effectiveGstRate = applyTax ? parseFloat(taxRate) || 18 : 0;
  const totalTax = applyTax
    ? Math.round(((taxableAmount * effectiveGstRate) / 100) * 100) / 100
    : 0;
  const grandTotal = Math.round((taxableAmount + totalTax) * 100) / 100;

  // Save Bill API Call
  const handleSaveBill = async (shouldOpenPrint = false) => {
    const cleanCustomerPhone = sanitizePhoneNumber(customerPhone);
    if (!customerName.trim() || cleanCustomerPhone.length !== PHONE_NUMBER_LENGTH) {
      if (!selectedCustomerId) {
        const inlineErrors = {};
        if (!newCustName.trim()) {
          inlineErrors.full_name = "Full name is required.";
        }
        if (newCustPhone.length !== PHONE_NUMBER_LENGTH) {
          inlineErrors.phone = `Enter a valid ${PHONE_NUMBER_LENGTH}-digit phone number.`;
        }
        setCustErrors(inlineErrors);
        scrollToCustomerError(Object.keys(inlineErrors)[0]);
      }
      toast.error("Please select a customer or enter Full Name & 10-digit Primary Phone");
      return;
    }

    if (!selectedCustomerId) {
      const inlineErrors = {};
      if (
        newCustEmail.trim() &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newCustEmail.trim())
      ) {
        inlineErrors.email = "Please enter a valid email address.";
      }
      if (!isValidDateOfBirth(newCustDob)) {
        inlineErrors.date_of_birth = DATE_OF_BIRTH_ERROR;
      }
      if (Object.keys(inlineErrors).length > 0) {
        setCustErrors(inlineErrors);
        const firstKey = Object.keys(inlineErrors)[0];
        toast.error(inlineErrors[firstKey]);
        scrollToCustomerError(firstKey);
        return;
      }
    }

    const validItems = items.filter(
      (it) => it.item_name && it.item_name.trim(),
    );
    if (validItems.length === 0) {
      toast.error("Please enter at least one item name and price");
      return;
    }

    // Stock validation: ensure no item exceeds available inventory
    const stockMap = new Map();
    availableParts.forEach((p) => {
      stockMap.set(p.id, Number(p.stock_quantity ?? p.quantity ?? 0));
    });
    const stockErrors = [];
    const requested = new Map();
    for (const it of validItems) {
      if (it.part_id) requested.set(it.part_id, (requested.get(it.part_id) || 0) + (parseInt(it.quantity, 10) || 1));
    }
    requested.forEach((qty, partId) => {
      if (stockMap.has(partId)) {
        const avail = stockMap.get(partId);
        if (qty > avail) {
          const part = availableParts.find((p) => p.id === partId);
          stockErrors.push(
            `"${partLabel(part)}" exceeds stock (Available: ${avail}, Requested: ${qty})`
          );
        }
      }
    });
    if (stockErrors.length > 0) {
      toast.error(`Insufficient stock: ${stockErrors.join(", ")}`);
      return;
    }

    try {
      setIsSubmitting(true);
      const payload = {
        customer_id: selectedCustomerId || undefined,
        customer_name: customerName.trim(),
        customer_phone: cleanCustomerPhone,
        customer_email: customerEmail.trim(),
        customer_address: customerAddress.trim(),
        place_of_supply: placeOfSupply,
        customer_gstin: customerGstin,
        items: validItems.map((it) => ({
          name: it.item_name,
          imei: it.description || "", // Stores IMEI / Serial / Description
          warranty: it.warranty || "",
          hsn: it.hsn || "8517",
          quantity: parseInt(it.quantity, 10) || 1,
          rate: parseFloat(it.unit_price) || 0,
          part_id: it.part_id || null,
        })),
        gst_enabled: applyTax,
        gst_type: gstType,
        gst_rate: effectiveGstRate,
        discount_type: discountType.toLowerCase(),
        discount_value: numDiscountVal,
        payment_mode: paymentMode,
        invoice_number: invoiceNumber,
        invoice_date: invoiceDate,
      };

      const res = await salesService.createSale(payload);
      const createdSale = res?.data?.sale || res?.sale;
      if (createdSale || res?.success) {
        const finalSale = createdSale || res?.data?.sale || res;
        setSavedBillData(finalSale);
        const invNum =
          finalSale.invoice_number || finalSale.invoice_no_seq || invoiceNumber;
        toast.success(
          `Bill #${invNum} saved & real PDF invoice sent to customer!`,
          { duration: 4000 },
        );

        if (shouldOpenPrint) {
          setIsPrintModalOpen(true);
        } else {
          // Immediately navigate back to sales list page
          navigate("/sales");
        }
      }
    } catch (err) {
      console.error("Failed to save sales bill:", err);
      toast.error(
        err.response?.data?.message || err.message || "Failed to save bill",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingInit) {
    return <FormSkeleton fields={6} />;
  }

  return (
    <div className="space-y-6 w-full pb-16">
      {/* Top Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("/sales")}
            className="p-2 rounded-xl text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] transition-all cursor-pointer active:scale-95"
            title="Back to sales"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h2 className="text-2xl sm:text-[28px] font-semibold text-[var(--spatial-text-title)] tracking-tight flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-[#0071e3] dark:text-[#0a84ff] border border-blue-500/20 flex items-center justify-center">
                <Receipt className="w-4 h-4" />
              </div>
              Generate Bill (Sell Phone & Parts)
            </h2>
            <p className="text-xs sm:text-[13px] text-[var(--spatial-text-muted)] mt-0.5 font-normal">
              Record sales, itemize phone IMEIs and replacement parts, configure
              GST tax & discounts
            </p>
          </div>
        </div>

        {/* Invoice Number & Date Badge */}
        <div className="hidden sm:flex items-center gap-2">
          <div className="px-3 py-1.5 rounded-full bg-blue-500/10 border border-blue-500/20 text-xs font-semibold text-[#0071e3] dark:text-[#0a84ff] tabular-nums">
            Bill #{invoiceNumber || "Assigned on save"}
          </div>
        </div>
      </div>

      <div className="space-y-6">
        {/* =================================================================== */}
        {/* SECTION 1: CUSTOMER INFORMATION (Exact like Create Repair Job Sheet)*/}
        {/* =================================================================== */}
        <Card
          title="1. Customer Information"
          subtitle="Select existing customer or register a new one"
          className="relative z-30"
          hover={false}
        >
          <div className="space-y-4">
            {/* Existing Customer Searchable Dropdown (Exact match with JobCreate) */}
            {/* <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                Select Existing Customer
              </label>
              <SpatialSelect
                options={customers.map((c) => ({
                  value: c.id,
                  label: c.full_name,
                  subtitle: c.phone,
                  badge: c.customer_code || "CUST",
                }))}
                value={selectedCustomerId}
                onChange={handleSelectExistingCustomer}
                placeholder="-- Select Customer or Search by Name / Phone --"
                searchable
                searchPlaceholder="Search customer by name, phone, code..."
              />
            </div> */}

            {/* Inline Quick Customer Creation Box (Exact match with JobCreate) */}
            <div className="p-4 bg-[var(--spatial-bg-card-subtle)] rounded-2xl border border-[var(--spatial-border)] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider">
                  Register New Customer
                </p>
                <span className="text-[11px] text-[var(--spatial-text-muted)]">
                  Fields marked <span className="text-rose-400">*</span> are required
                </span>
              </div>

              <div className="space-y-3">
                {/* Row 1: Basic Info (3-column responsive grid) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 items-start">
                  <div data-cust-error-field="full_name">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Full Name <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Rahul Sharma"
                      value={newCustName}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (selectedCustomerId) setSelectedCustomerId("");
                        setNewCustName(val);
                        if (custErrors.full_name && val.trim()) {
                          setCustErrors((prev) => ({ ...prev, full_name: "" }));
                        }
                      }}
                      className={`w-full px-3 py-2 spatial-input rounded-xl text-xs ${
                        custErrors.full_name
                          ? "border-rose-500/80 ring-1 ring-rose-500/30"
                          : ""
                      }`}
                    />
                    {custErrors.full_name && (
                      <p className="text-[11px] text-rose-500 font-medium mt-1">
                        {custErrors.full_name}
                      </p>
                    )}
                  </div>

                  <div className="relative" ref={phoneLookupRef} data-cust-error-field="phone">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Primary Phone <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={PHONE_NUMBER_LENGTH}
                      pattern="[0-9]{10}"
                      {...numberInputProps({ allowDecimal: false })}
                      placeholder="e.g. 9876543210"
                      value={newCustPhone}
                      onFocus={() => {
                        if (matchedCustomers.length > 0 && !selectedCustomerId) {
                          setIsMatchDropdownOpen(true);
                        }
                      }}
                      onChange={(e) => {
                        const phone = sanitizePhoneNumber(e.target.value);
                        if (selectedCustomerId) setSelectedCustomerId("");
                        setNewCustPhone(phone);
                        if (newCustSameAsPhone) setNewCustWhatsapp(phone);
                        if (
                          custErrors.phone &&
                          phone.length === PHONE_NUMBER_LENGTH
                        ) {
                          setCustErrors((prev) => ({ ...prev, phone: "" }));
                        }
                        setIsMatchDropdownOpen(
                          phone.length >= 3 &&
                            customers.some((c) => matchesCustomerPhone(c, phone)),
                        );
                      }}
                      className={`w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono ${
                        custErrors.phone
                          ? "border-rose-500/80 ring-1 ring-rose-500/30"
                          : ""
                      }`}
                    />
                    {custErrors.phone && (
                      <p className="text-[11px] text-rose-500 font-medium mt-1">
                        {custErrors.phone}
                      </p>
                    )}

                    {/* Auto-matching Existing Customer Dropdown */}
                    {isMatchDropdownOpen && matchedCustomers.length > 0 && (
                      <div className="absolute z-50 left-0 right-0 mt-1.5 bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] rounded-xl shadow-2xl overflow-hidden backdrop-blur-xl">
                        <div className="px-3 py-1.5 bg-blue-500/10 border-b border-[var(--spatial-border)] flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-[#0071e3] dark:text-[#0a84ff]">
                          <span>Matching Customers</span>
                          <button
                            type="button"
                            onClick={() => setIsMatchDropdownOpen(false)}
                            className="text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] cursor-pointer"
                          >
                            Close
                          </button>
                        </div>
                        <div className="max-h-48 overflow-y-auto divide-y divide-[var(--spatial-border)]">
                          {matchedCustomers.map((match) => (
                            <button
                              key={match.id}
                              type="button"
                              onClick={() => handleSelectMatchedCustomer(match)}
                              className="w-full text-left px-3 py-2 hover:bg-[var(--spatial-bg-card-subtle)] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-[var(--spatial-text-title)] truncate">
                                  {match.full_name}
                                </p>
                                <p className="text-[11px] font-mono text-[var(--spatial-text-muted)] truncate">
                                  {match.phone}
                                  {match.email ? ` • ${match.email}` : ""}
                                </p>
                              </div>
                              <span className="shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-[#0071e3] dark:text-[#0a84ff] border border-blue-500/20">
                                Select
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div data-cust-error-field="email">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Email Address (Mail ID) <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="email"
                      placeholder="e.g. customer@example.com"
                      value={newCustEmail}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewCustEmail(val);
                        if (
                          custErrors.email &&
                          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())
                        ) {
                          setCustErrors((prev) => ({ ...prev, email: "" }));
                        }
                      }}
                      className={`w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono ${
                        custErrors.email
                          ? "border-rose-500/80 ring-1 ring-rose-500/30"
                          : ""
                      }`}
                    />
                    {custErrors.email && (
                      <p className="text-[11px] text-rose-500 font-medium mt-1">
                        {custErrors.email}
                      </p>
                    )}
                  </div>
                </div>

                {/* WhatsApp & Alternate Phone Checkboxes */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 pt-1 flex-wrap">
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-body)] select-none">
                    <input
                      type="checkbox"
                      checked={newCustSameAsPhone}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setNewCustSameAsPhone(checked);
                        if (checked) {
                          setNewCustWhatsapp(newCustPhone);
                          if (custErrors.whatsapp_number) {
                            setCustErrors((prev) => ({
                              ...prev,
                              whatsapp_number: "",
                            }));
                          }
                        } else {
                          setNewCustWhatsapp("");
                        }
                      }}
                      className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
                    />
                    <span className="font-medium">
                      WhatsApp number is same as Phone
                    </span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-title)] select-none font-medium">
                    <input
                      type="checkbox"
                      checked={newCustHasAltPhone}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setNewCustHasAltPhone(checked);
                        if (!checked) {
                          setNewCustAltPhone("");
                          setNewCustAltWhatsapp("");
                        }
                      }}
                      className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
                    />
                    <span>Add Alternate Phone Number (In-Repair Contact)</span>
                  </label>
                </div>

                {/* Conditional WhatsApp / Alternate Numbers Grid */}
                {(!newCustSameAsPhone || newCustHasAltPhone) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 p-3 bg-[var(--spatial-bg-card)]/60 border border-[var(--spatial-border)] rounded-xl">
                    {!newCustSameAsPhone && (
                      <div data-cust-error-field="whatsapp_number">
                        <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                          Primary WhatsApp Number <span className="text-rose-400">*</span>
                        </label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={PHONE_NUMBER_LENGTH}
                          pattern="[0-9]{10}"
                          {...numberInputProps({ allowDecimal: false })}
                          placeholder="Separate WhatsApp number"
                          value={newCustWhatsapp}
                          onChange={(e) => {
                            const wp = sanitizePhoneNumber(e.target.value);
                            setNewCustWhatsapp(wp);
                            if (
                              custErrors.whatsapp_number &&
                              wp.length === PHONE_NUMBER_LENGTH
                            ) {
                              setCustErrors((prev) => ({
                                ...prev,
                                whatsapp_number: "",
                              }));
                            }
                          }}
                          className={`w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono ${
                            custErrors.whatsapp_number
                              ? "border-rose-500/80 ring-1 ring-rose-500/30"
                              : ""
                          }`}
                        />
                        {custErrors.whatsapp_number && (
                          <p className="text-[11px] text-rose-500 font-medium mt-1">
                            {custErrors.whatsapp_number}
                          </p>
                        )}
                      </div>
                    )}

                    {newCustHasAltPhone && (
                      <>
                        <div>
                          <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                            Alternate Phone Number
                          </label>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={PHONE_NUMBER_LENGTH}
                            pattern="[0-9]{10}"
                            {...numberInputProps({ allowDecimal: false })}
                            placeholder="Secondary phone"
                            value={newCustAltPhone}
                            onChange={(e) => {
                              const phone = sanitizePhoneNumber(e.target.value);
                              setNewCustAltPhone(phone);
                              if (!newCustAltWhatsapp) {
                                setNewCustAltWhatsapp(phone);
                              }
                            }}
                            className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-1">
                            Alternate WhatsApp Number
                          </label>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={PHONE_NUMBER_LENGTH}
                            pattern="[0-9]{10}"
                            {...numberInputProps({ allowDecimal: false })}
                            placeholder="Active alternate WP"
                            value={newCustAltWhatsapp}
                            onChange={(e) =>
                              setNewCustAltWhatsapp(
                                sanitizePhoneNumber(e.target.value),
                              )
                            }
                            className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono border-emerald-500/40 focus:border-emerald-500"
                          />
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Row 2 & Row 3: Personal & Address Details (3-column responsive grid) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 items-start">
                  <div data-cust-error-field="date_of_birth">
                    <DateOfBirthField
                      value={newCustDob}
                      onChange={(val) => {
                        setNewCustDob(val);
                        if (custErrors.date_of_birth) {
                          setCustErrors((prev) => ({
                            ...prev,
                            date_of_birth: "",
                          }));
                        }
                      }}
                      error={custErrors.date_of_birth}
                      labelClassName="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1"
                    />
                  </div>

                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Address
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. House / Street / Area"
                      value={newCustAddress}
                      onChange={(e) => setNewCustAddress(e.target.value)}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      City
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Surat"
                      value={newCustCity}
                      onChange={(e) => setNewCustCity(e.target.value)}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      State
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Gujarat"
                      value={newCustState}
                      onChange={(e) => setNewCustState(e.target.value)}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                    />
                  </div>

                  <div className="sm:col-span-2 md:col-span-1">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Postal Code
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 395006"
                      value={newCustPostalCode}
                      onChange={(e) => setNewCustPostalCode(e.target.value)}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                    />
                  </div>

                  <div className="col-span-full">
                    <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                      Internal Notes
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Any special customer notes or preferences..."
                      value={newCustNotes}
                      onChange={(e) => setNewCustNotes(e.target.value)}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:justify-end pt-1">
                  {matchedCustomers.length === 0 && (
                    <Button
                      loadingText="Registering…"
                      type="button"
                      variant="outline"
                      size="sm"
                      className="w-full sm:w-auto"
                      loading={isCreatingCustomer}
                      onClick={handleQuickCustomerCreate}
                    >
                      Register & Select
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Selected Customer Contact Details Preview */}
            {selectedCustomerObj && (
              <div className="p-3.5 bg-[var(--spatial-bg-card-subtle)] rounded-xl border border-[var(--spatial-border)] hover:border-[#0071e3]/40 text-xs space-y-2 mt-2 transition-all">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--spatial-text-title)]">
                      {selectedCustomerObj.full_name}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] text-[var(--spatial-text-muted)] text-[10px] font-medium">
                      {selectedCustomerObj.user_type || "End User"} •{" "}
                      {selectedCustomerObj.gender || "male"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-[#0071e3] dark:text-[#0a84ff] text-[11px] tracking-tight">
                      {selectedCustomerObj.customer_code || "CUST"}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSelectExistingCustomer("")}
                      className="text-[11px] font-medium text-[var(--spatial-text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 text-[11px]">
                  <div>
                    <span className="text-[var(--spatial-text-muted)]">
                      Primary Phone:
                    </span>
                    <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">
                      {selectedCustomerObj.phone || "N/A"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[var(--spatial-text-muted)]">
                      WhatsApp Number:
                    </span>
                    <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">
                      {selectedCustomerObj.whatsapp_number ||
                        selectedCustomerObj.phone ||
                        "N/A"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[var(--spatial-text-muted)]">
                      Alternate Phone:
                    </span>
                    <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">
                      {selectedCustomerObj.alternate_phone || "None"}
                    </p>
                  </div>
                  <div>
                    <span className="text-[var(--spatial-text-muted)]">
                      Alternate WhatsApp:
                    </span>
                    <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">
                      {selectedCustomerObj.alternate_whatsapp ||
                        selectedCustomerObj.alternate_phone ||
                        "None"}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-[var(--spatial-text-muted)] pt-1.5 border-t border-[var(--spatial-border)] flex-wrap gap-2">
                  <div>
                    <span>Mail ID:</span>{" "}
                    <span className="text-[var(--spatial-text-title)] font-medium">
                      {selectedCustomerObj.email || "None"}
                    </span>
                  </div>
                  {selectedCustomerObj.address && (
                    <div className="truncate max-w-sm">
                      <span>Address:</span>{" "}
                      <span className="text-[var(--spatial-text-title)] font-medium">
                        {selectedCustomerObj.address}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Billing Specific Info: Place of Supply, GSTIN & Payment Mode */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 pt-3 border-t border-[var(--spatial-border)]">
                

              <div className="sm:col-span-2 md:col-span-1">
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1.5">
                  Payment Mode
                </label>
                <SpatialSelect
                  value={paymentMode}
                  onChange={(val) => setPaymentMode(val)}
                  options={[
                    { value: "CASH", label: "Cash" },
                    { value: "UPI", label: "UPI / QR Code" },
                    { value: "CARD", label: "Credit / Debit Card" },
                    { value: "BANK_TRANSFER", label: "Bank Transfer / NEFT" },
                  ]}
                  placeholder="Select Payment Mode"
                  searchable={false}
                />
              </div>
            </div>
          </div>
        </Card>

        {/* =================================================================== */}
        {/* SECTION 2: PREPARE REPAIR ESTIMATE                                  */}
        {/* (Exact layout from JobDetail.jsx: Prepare Repair Estimate)          */}
        {/* =================================================================== */}
        <Card
          title="2. Prepare Repair Estimate"
          subtitle="Configure items, IMEIs/serials, warranties, discounts, and GST tax"
          className="relative z-20 space-y-5"
          hover={false}
        >
          {/* Discount Card with Radio Option (Amount vs Percentage) */}
          <div className="p-4 bg-[var(--spatial-bg-card-subtle)] rounded-xl border border-[var(--spatial-border)]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase tracking-wider">
                Discount Mode
              </label>
              {/* Radio options: Amount vs Percentage */}
              <div className="inline-flex items-center gap-4 bg-[var(--spatial-input-bg)] px-3 py-1.5 rounded-lg border border-[var(--spatial-border)] text-xs font-semibold">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--spatial-text-body)] hover:text-sky-500 transition-colors">
                  <input
                    type="radio"
                    name="discount_mode"
                    value="AMOUNT"
                    checked={discountType === "AMOUNT"}
                    onChange={() => setDiscountType("AMOUNT")}
                    className="w-4 h-4 text-sky-500 border-[var(--spatial-border)] focus:ring-sky-500 cursor-pointer"
                  />
                  <span>Amount (₹)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--spatial-text-body)] hover:text-sky-500 transition-colors">
                  <input
                    type="radio"
                    name="discount_mode"
                    value="PERCENTAGE"
                    checked={discountType === "PERCENTAGE"}
                    onChange={() => setDiscountType("PERCENTAGE")}
                    className="w-4 h-4 text-sky-500 border-[var(--spatial-border)] focus:ring-sky-500 cursor-pointer"
                  />
                  <span>Percentage (%)</span>
                </label>
              </div>
            </div>

            <div className="max-w-md">
              <div className="relative">
                {discountType === "AMOUNT" ? (
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)] font-mono text-sm">
                    ₹
                  </span>
                ) : (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)] font-mono text-sm font-bold">
                    %
                  </span>
                )}
                <input
                  type="number"
                  step={discountType === "PERCENTAGE" ? "0.1" : "1"}
                  min="0"
                  max={discountType === "PERCENTAGE" ? "100" : MAX_CURRENCY_AMOUNT}
                  {...numberInputProps()}
                  placeholder={
                    discountType === "PERCENTAGE" ? "e.g. 10 (%)" : "0.00"
                  }
                  value={discountValue}
                  onChange={(e) => setDiscountValue(limitNumberValue(e.target.value, {
                    max: discountType === "PERCENTAGE" ? 100 : MAX_CURRENCY_AMOUNT,
                  }))}
                  className={`w-full h-11 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-xl text-sm font-mono text-[var(--spatial-text-title)] placeholder:text-[var(--spatial-text-muted)] focus:ring-2 focus:ring-sky-500 focus:border-sky-500 focus:outline-none ${
                    discountType === "AMOUNT" ? "pl-8 pr-3" : "pl-3 pr-8"
                  }`}
                />
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--spatial-text-muted)] mt-1.5">
                <span>
                  {discountType === "PERCENTAGE"
                    ? "Promotional or loyalty percentage discount"
                    : "Fixed currency discount deduction"}
                </span>
                {discountAmount > 0 && (
                  <span className="font-semibold text-emerald-500 font-mono">
                    = -{formatIndianCurrency(discountAmount, true)} off
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* GST / Tax Toggle & Rate Control (Same like Prepare Repair Estimate) */}
          <div className="p-4 bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyTax}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setApplyTax(checked);
                      if (checked && (!taxRate || taxRate === 0))
                        setTaxRate(18);
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-[var(--spatial-border)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                </label>
                <div>
                  <span className="text-xs font-bold text-[var(--spatial-text-title)] uppercase tracking-wide block">
                    {applyTax
                      ? "GST / Tax is Applied (ON - Tax Invoice)"
                      : "GST / Tax is Disabled (OFF - Retail Bill)"}
                  </span>
                  <p className="text-[11px] text-[var(--spatial-text-muted)]">
                    {applyTax
                      ? "Tax will be computed and itemized on the final invoice"
                      : "Customer will only pay subtotal without additional GST"}
                  </p>
                </div>
              </div>

              {applyTax && (
                <div className="flex items-center gap-4">
                  {/* Radio: IGST vs CGST+SGST */}
                  <div className="inline-flex items-center gap-3 text-xs font-semibold text-[var(--spatial-text-title)]">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="tax_jurisdiction"
                        checked={gstType === "IGST"}
                        onChange={() => setGstType("IGST")}
                        className="text-sky-500"
                      />
                      <span>IGST</span>
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="radio"
                        name="tax_jurisdiction"
                        checked={gstType === "CGST_SGST"}
                        onChange={() => setGstType("CGST_SGST")}
                        className="text-sky-500"
                      />
                      <span>CGST + SGST</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-lg px-3 py-1.5 shadow-2xs">
                    <span className="text-xs font-semibold text-[var(--spatial-text-muted)]">
                      Rate:
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="100"
                      {...numberInputProps()}
                      value={taxRate}
                      onChange={(e) => setTaxRate(limitNumberValue(e.target.value, { max: 100 }))}
                      className="w-12 text-xs font-mono font-bold text-[var(--spatial-text-title)] bg-transparent focus:outline-none text-right"
                    />
                    <span className="text-xs font-bold text-[var(--spatial-text-title)]">
                      %
                    </span>
                  </div>
                </div>
              )}
            </div>

            {applyTax && (
              <div className="flex items-center gap-1.5 pt-2 border-t border-[var(--spatial-border)]">
                <span className="text-[10px] text-[var(--spatial-text-muted)] font-semibold uppercase">
                  Presets:
                </span>
                {[5, 12, 18, 28].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setTaxRate(rate)}
                    className={`px-2.5 py-0.5 rounded text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                      Number(taxRate) === rate
                        ? "bg-emerald-600 text-white shadow-2xs"
                        : "bg-[var(--spatial-bg-card)] hover:bg-[var(--spatial-bg-card-hover)] text-[var(--spatial-text-title)] border border-[var(--spatial-border)]"
                    }`}
                  >
                    {rate}% GST
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Parts & Repair Details List */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <label className="text-xs font-bold text-[var(--spatial-text-title)] uppercase tracking-wider">
                  Parts & Repair Details
                </label>
                <span className="px-2 py-0.5 text-[11px] font-semibold bg-sky-500/10 text-sky-500 dark:text-sky-400 border border-sky-500/20 rounded-full">
                  {items.length} {items.length === 1 ? "item" : "items"}
                </span>
              </div>

              {/* Quick Pick From Inventory with custom Spatial Parts Picker */}
              {availableParts.length > 0 && (
                <SpatialPartsPicker
                  loadParts={partsService.getParts}
                  onSelect={handleSelectFromInventoryPart}
                  placeholder="+ From Inventory..."
                />
              )}
            </div>

            {availableParts.length > 0 && (
              <p className="text-xs text-[var(--spatial-text-muted)]">
                Use From Inventory to deduct stock for the exact model, color and quality.
              </p>
            )}

            {/* Column Headers for desktop (With Warranty Input Field) */}
            <div className="hidden lg:grid lg:grid-cols-12 gap-3 px-3.5 py-2.5 bg-[var(--spatial-table-header-bg)] rounded-xl text-xs font-bold text-[var(--spatial-text-muted)] uppercase tracking-wider border border-[var(--spatial-border)]">
              <div className="col-span-5">Item / Phone / Part Name</div>
              <div className="col-span-2">Warranty</div>
              <div className="col-span-1 text-center">Qty</div>
              <div className="col-span-2 text-right pr-2">Price (₹)</div>
              <div className="col-span-2 text-right pr-2">Total</div>
            </div>

            {/* Item Field Rows */}
            <div className="space-y-3">
              {items.map((item, idx) => {
                const qty = Math.max(1, parseInt(item.quantity, 10) || 1);
                const price = Math.max(0, parseFloat(item.unit_price) || 0);
                const lineTotal = qty * price;

                return (
                  <div
                    key={item.id || idx}
                    className="p-3.5 bg-[var(--spatial-bg-card)] hover:bg-[var(--spatial-bg-card-hover)] border border-[var(--spatial-border)] rounded-2xl transition-all shadow-xs space-y-3"
                  >
                    {/* Row 1: Item Name, Warranty, Qty, Price, Total & Delete */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
                      {/* 1. Item Name Input */}
                      <div className="sm:col-span-2 lg:col-span-5">
                        <label className="block lg:hidden text-xs font-semibold text-[var(--spatial-text-muted)] mb-1">
                          Item / Phone / Part Name
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. iPhone 15 Pro Max, Original AMOLED Screen, Battery..."
                          value={item.item_name || ""}
                          onChange={(e) =>
                            handleUpdateItem(idx, "item_name", e.target.value)
                          }
                          className="w-full h-11 px-3.5 py-2 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-xl text-xs sm:text-sm text-[var(--spatial-text-title)] placeholder:text-[var(--spatial-text-muted)] focus:ring-2 focus:ring-sky-500 focus:border-sky-500 focus:outline-none font-medium"
                        />
                      </div>

                      {/* 2. Warranty Input Field */}
                      <div className="sm:col-span-1 lg:col-span-2">
                        <label className="block lg:hidden text-xs font-semibold text-[var(--spatial-text-muted)] mb-1">
                          Warranty
                        </label>
                        <SpatialWarrantyInput
                          value={item.warranty || ""}
                          onChange={(val) =>
                            handleUpdateItem(idx, "warranty", val)
                          }
                          placeholder="e.g. 1 Year, 6 Months..."
                          heightClass="h-11"
                        />
                      </div>

                      {/* 3. Quantity Input */}
                      <div className="sm:col-span-1 lg:col-span-1">
                        <label className="block lg:hidden text-xs font-semibold text-[var(--spatial-text-muted)] mb-1">
                          Qty
                        </label>
                        <input
                          type="number"
                          min="1"
                          max={
                            price > 0
                              ? Math.max(1, Math.floor(MAX_LINE_TOTAL / price))
                              : Math.floor(MAX_LINE_TOTAL)
                          }
                          step="1"
                          {...numberInputProps({ allowDecimal: false })}
                          value={item.quantity || 1}
                          onChange={(e) =>
                            handleItemNumberChange(idx, "quantity", e.target.value)
                          }
                          className="w-full h-11 py-2 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-xl text-xs sm:text-sm font-mono text-center font-bold text-[var(--spatial-text-title)] focus:ring-2 focus:ring-sky-500 focus:outline-none"
                        />
                      </div>

                      {/* 4. Price Input */}
                      <div className="sm:col-span-1 lg:col-span-2">
                        <label className="block lg:hidden text-xs font-semibold text-[var(--spatial-text-muted)] mb-1">
                          Price (₹)
                        </label>
                        <div className="relative">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)] text-xs font-mono font-bold">
                            ₹
                          </span>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            max={MAX_LINE_TOTAL / qty}
                            {...numberInputProps()}
                            placeholder="0.00"
                            value={item.unit_price}
                            onChange={(e) =>
                              handleItemNumberChange(
                                idx,
                                "unit_price",
                                e.target.value,
                              )
                            }
                            className="w-full h-11 pl-6 pr-2.5 py-2 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-xl text-xs sm:text-sm font-mono text-right font-bold text-[var(--spatial-text-title)] placeholder:text-[var(--spatial-text-muted)] focus:ring-2 focus:ring-sky-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* 5. Total & Remove Button */}
                      <div className="sm:col-span-1 lg:col-span-2 flex items-center justify-between lg:justify-end gap-2">
                        <div className="lg:hidden">
                          <span className="text-xs font-semibold text-[var(--spatial-text-muted)] block">
                            Total
                          </span>
                          <span className="font-mono text-xs sm:text-sm font-bold text-[var(--spatial-text-title)]">
                            {formatIndianCurrency(lineTotal, true)}
                          </span>
                        </div>

                        <span className="hidden lg:inline-block font-mono text-xs sm:text-sm font-bold text-[var(--spatial-text-title)] text-right whitespace-nowrap">
                          {formatIndianCurrency(lineTotal, true)}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleRemoveEstimateItem(idx)}
                          title="Remove this item"
                          className="p-2 text-[var(--spatial-text-muted)] hover:text-rose-500 hover:bg-rose-500/10 rounded-xl transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Row 2: Description / Serial / IMEI Input (Next Row, Wide Dedicated Field) */}
                    <div className="pt-2 border-t border-[var(--spatial-border)]/50">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-3">
                        <span className="text-[11px] font-bold text-[var(--spatial-text-muted)] uppercase tracking-wider shrink-0 flex items-center gap-1">
                          Description / Serial / IMEI:
                        </span>
                        <input
                          type="text"
                          placeholder="e.g. IMEI 358901234567890 / Serial Number / Storage / Color / Device Notes..."
                          value={item.description || ""}
                          onChange={(e) =>
                            handleUpdateItem(idx, "description", e.target.value)
                          }
                          className="flex-1 h-10 px-3.5 py-2 bg-[var(--spatial-input-bg)] border border-[var(--spatial-border)] rounded-xl text-xs sm:text-sm text-[var(--spatial-text-title)] placeholder:text-[var(--spatial-text-muted)] focus:ring-2 focus:ring-sky-500 focus:border-sky-500 focus:outline-none font-mono"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* + Add Another Item Button (Exact dashed style like JobDetail) */}
              <button
                type="button"
                onClick={handleAddEstimateItem}
                className="w-full py-2.5 px-3 bg-[var(--spatial-bg-card-subtle)] hover:bg-[var(--spatial-bg-card-hover)] text-sky-500 hover:text-sky-400 border-2 border-dashed border-sky-500/30 hover:border-sky-500/50 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-all shadow-sm group cursor-pointer"
              >
                <div className="w-5 h-5 rounded-full bg-sky-500/10 group-hover:bg-sky-500/20 text-sky-500 flex items-center justify-center transition-colors">
                  <Plus className="w-3.5 h-3.5" />
                </div>
                <span>Add Another Item / Product</span>
              </button>
            </div>
          </div>
        </Card>

        {/* =================================================================== */}
        {/* SECTION 3: INVOICE SUMMARY & CHECKOUT ACTIONS                       */}
        {/* =================================================================== */}
        <Card
          title="3. Invoice Summary & Actions"
          subtitle="Review payable amount, tax breakdown, and record or print bill"
          className="relative z-10"
          hover={false}
        >
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-4 text-[var(--spatial-text-muted)]">
                  <span>Items Subtotal:</span>
                  <span className="font-mono font-bold text-[var(--spatial-text-title)]">
                    {formatIndianCurrency(rawSubtotal, true)}
                  </span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex items-center gap-4 text-emerald-400">
                    <span>Discount Applied:</span>
                    <span className="font-mono font-bold">
                      -{formatIndianCurrency(discountAmount, true)}
                    </span>
                  </div>
                )}
                {applyTax && (
                  <div className="flex items-center gap-4 text-[var(--spatial-text-muted)]">
                    <span>
                      GST ({taxRate}% {gstType}):
                    </span>
                    <span className="font-mono font-bold text-[var(--spatial-text-title)]">
                      +{formatIndianCurrency(totalTax, true)}
                    </span>
                  </div>
                )}
              </div>

              <div className="text-right">
                <span className="text-[11px] font-bold text-[var(--spatial-text-muted)] uppercase tracking-wider block">
                  Total Amount Payable
                </span>
                <span className="text-2xl sm:text-3xl font-black font-mono text-emerald-400">
                  {formatIndianCurrency(grandTotal, true)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-4 border-t border-[var(--spatial-border)] flex-wrap">
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => navigate("/sales")}
              >
                Cancel
              </Button>

              <Button
                loadingText="Saving…"
                type="button"
                variant="secondary"
                size="md"
                icon={Save}
                disabled={isSubmitting}
                onClick={() => handleSaveBill(false)}
              >
                Save Bill Only
              </Button>

              <Button
                variant="unstyled"
                loadingText="Saving…"
                type="button"
                disabled={isSubmitting}
                onClick={() => handleSaveBill(true)}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-5 py-2.5 rounded-xl shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Printer className="w-4 h-4" />
                Save & Print Bill
              </Button>
            </div>
          </div>
        </Card>
      </div>

      {/* ===================================================================== */}
      {/* MODAL: SAME TO SAME PRINTABLE BILL ON SAVE & PRINT (PORTAL)           */}
      {/* ===================================================================== */}
      {isPrintModalOpen && savedBillData && createPortal(
        <div
          id="print-sale-invoice-portal"
          className="print-modal-portal fixed inset-0 z-[9999] overflow-y-auto bg-slate-950/85 backdrop-blur-md flex items-start justify-center p-2 sm:p-4 md:p-6 print:p-0 print:bg-white print:static"
        >
          {/* Click outside backdrop */}
          <div
            className="fixed inset-0 bg-transparent no-print cursor-pointer"
            onClick={() => {
              setIsPrintModalOpen(false);
              navigate("/sales");
            }}
          />

          <div
            className="print-modal-card relative w-full max-w-5xl my-4 sm:my-8 bg-white rounded-2xl shadow-2xl border border-slate-300 z-10 overflow-hidden flex flex-col print:border-none print:shadow-none print:m-0 print:p-0 print:max-w-none"
            style={{ colorScheme: 'light', backgroundColor: '#ffffff' }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Top Bar */}
            <div className="no-print flex items-center justify-between px-5 py-3.5 bg-slate-900 text-white border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-600 flex items-center justify-center text-white shadow-xs">
                  <FileText className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold tracking-tight">
                    {getShopDetails(shopProfile).name} — Sales & Quick Billing
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Invoice: #{savedBillData.invoice_number || savedBillData.invoice_no_seq || 'FINAL'} • Customer: {savedBillData.customer_name || 'Walk-in Customer'} • Date: {formatInvoiceDate(savedBillData.invoice_date || new Date())}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsPrintModalOpen(false);
                  navigate("/sales");
                }}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors border border-slate-700 cursor-pointer"
              >
                <span>✕ Close & View Sales</span>
              </button>
            </div>

            {/* Document Content */}
            <div
              className="p-3 sm:p-6 overflow-y-auto max-h-[82vh] bg-slate-100 print:max-h-none print:overflow-visible print:p-0 print:bg-white flex flex-col items-center"
              style={{ colorScheme: 'light', backgroundColor: '#f1f5f9' }}
            >
              <SameToSameBillPrintable
                sale={savedBillData}
                shop={shopProfile}
                isPreview={false}
                onPrint={() => window.print()}
                onClose={() => {
                  setIsPrintModalOpen(false);
                  navigate("/sales");
                }}
              />
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
