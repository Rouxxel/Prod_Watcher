package com.prodwatch.api.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.prodwatch.api.entity.AuditEntry;

public interface AuditEntryRepository extends JpaRepository<AuditEntry, UUID> {

    List<AuditEntry> findByEntityOrderByCreatedAtDesc(String entity);

    List<AuditEntry> findByUser_IdOrderByCreatedAtDesc(UUID userId);

    List<AuditEntry> findByEntityIdOrderByCreatedAtDesc(UUID entityId);

    List<AuditEntry> findByCreatedAtBetweenOrderByCreatedAtDesc(Instant from, Instant to);

    Optional<AuditEntry> findByIdAndEcosystem_Id(UUID id, UUID ecosystemId);

    @Query(value = """
            select ae.* from audit_entries ae where ae.ecosystem_id = :ecosystemId
              and (cast(:action as varchar) is null or ae.action = :action)
              and (cast(:entity as varchar) is null or ae.entity = :entity)
              and (cast(:userId as uuid) is null or ae.user_id = :userId)
              and ae.created_at >= coalesce(:from, ae.created_at)
              and ae.created_at <= coalesce(:to, ae.created_at)
              and (cast(:before as timestamp with time zone) is null or ae.created_at < :before)
              and (:wide or exists (
                  select 1 from audit_warehouse_sites s left join warehouse_assignments a
                    on a.ecosystem_id = s.ecosystem_id and a.warehouse_id = s.warehouse_id and a.user_id = :actor
                  where s.ecosystem_id = ae.ecosystem_id and s.audit_id = ae.id group by s.audit_id
                  having count(a.warehouse_id) = count(*)))
              order by ae.created_at desc
            """, nativeQuery = true)
    List<AuditEntry> findWithFilters(
            @Param("ecosystemId") UUID ecosystemId,
            @Param("action") String action,
            @Param("entity") String entity,
            @Param("userId") UUID userId,
            @Param("from") Instant from,
            @Param("to") Instant to,
            @Param("before") Instant before,
            @Param("actor") UUID actor,
            @Param("wide") boolean workspaceWide);
}
