package com.prodwatch.api.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;

import com.prodwatch.api.entity.Warehouse;

public interface WarehouseRepository extends JpaRepository<Warehouse, UUID> {

    List<Warehouse> findAllByEcosystem_Id(UUID ecosystemId);

    Optional<Warehouse> findFirstByEcosystem_IdOrderByCreatedAtAscIdAsc(UUID ecosystemId);

    Optional<Warehouse> findByIdAndEcosystem_Id(UUID id, UUID ecosystemId);

    boolean existsByIdAndEcosystem_Id(UUID id, UUID ecosystemId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Warehouse> findForUpdateByIdAndEcosystem_Id(UUID id, UUID ecosystemId);
}
