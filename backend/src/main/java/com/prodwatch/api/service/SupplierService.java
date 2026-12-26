package com.prodwatch.api.service;

import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.stream.Stream;

import com.prodwatch.api.dto.supplier.SupplierDetails;
import com.prodwatch.api.dto.supplier.SupplierResponse;
import com.prodwatch.api.error.BusinessRuleException;
import com.prodwatch.api.error.ResourceNotFoundException;
import com.prodwatch.api.repository.CatalogAllocationLock;
import com.prodwatch.api.repository.SupplierRepository;
import com.prodwatch.api.security.CurrentUser;
import com.prodwatch.api.security.RoleChecker;
import com.prodwatch.api.security.TenantContext;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SupplierService {

    private final SupplierRepository suppliers;
    private final CatalogAllocationLock allocationLock;

    public SupplierService(SupplierRepository suppliers, CatalogAllocationLock allocationLock) {
        this.suppliers = suppliers;
        this.allocationLock = allocationLock;
    }

    public List<SupplierResponse> search(String search, boolean includeArchived, CurrentUser actor) {
        UUID ecosystemId = requireWorkspaceAdmin(actor);
        requireText(search);
        if (search.length() > 128) {
            throw new BusinessRuleException("Supplier search must use at most 128 characters", "VALIDATION_FAILED");
        }
        return suppliers.search(ecosystemId, search.strip().toLowerCase(Locale.ROOT), includeArchived);
    }

    public SupplierResponse get(UUID id, CurrentUser actor) {
        return requireSupplier(requireWorkspaceAdmin(actor), id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupplierResponse create(SupplierDetails details, CurrentUser actor) {
        UUID ecosystemId = requireWorkspaceAdmin(actor);
        String nameKey = validateDetails(details);
        allocationLock.acquire(ecosystemId);
        requireAvailableName(ecosystemId, nameKey, null);
        UUID id = UUID.randomUUID();
        suppliers.insert(ecosystemId, id, nameKey, details);
        return requireSupplier(ecosystemId, id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupplierResponse update(UUID id, SupplierDetails details, CurrentUser actor) {
        UUID ecosystemId = requireWorkspaceAdmin(actor);
        String nameKey = validateDetails(details);
        allocationLock.acquire(ecosystemId);
        if (requireSupplier(ecosystemId, id).archivedAt() != null) {
            throw new BusinessRuleException("Supplier is archived", "SUPPLIER_ARCHIVED");
        }
        requireAvailableName(ecosystemId, nameKey, id);
        suppliers.update(ecosystemId, id, nameKey, details);
        return requireSupplier(ecosystemId, id);
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupplierResponse archive(UUID id, CurrentUser actor) {
        UUID ecosystemId = requireWorkspaceAdmin(actor);
        allocationLock.acquire(ecosystemId);
        suppliers.archive(ecosystemId, id);
        return requireSupplier(ecosystemId, id);
    }

    private static UUID requireWorkspaceAdmin(CurrentUser actor) {
        RoleChecker.requireAdmin(actor);
        return TenantContext.requireEcosystemId(actor);
    }

    private SupplierResponse requireSupplier(UUID ecosystemId, UUID id) {
        return suppliers.findById(ecosystemId, id)
                .orElseThrow(() -> new ResourceNotFoundException("Supplier not found"));
    }

    private void requireAvailableName(UUID ecosystemId, String nameKey, UUID id) {
        if (suppliers.findIdByName(ecosystemId, nameKey).filter(existing -> !existing.equals(id)).isPresent()) {
            throw new BusinessRuleException("Supplier name already exists", "SUPPLIER_NAME_ALREADY_EXISTS");
        }
    }

    private static String validateDetails(SupplierDetails details) {
        Stream.of(details.name(), details.contactName(), details.contactEmail(), details.contactPhone(),
                details.paymentTerms()).forEach(SupplierService::requireText);
        return details.name().toLowerCase(Locale.ROOT);
    }

    private static void requireText(String value) {
        if (value != null && value.indexOf(0) >= 0) {
            throw new BusinessRuleException("Invalid supplier text", "VALIDATION_FAILED");
        }
    }
}
