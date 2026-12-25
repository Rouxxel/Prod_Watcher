package com.prodwatch.api.repository;

import java.util.Optional;
import java.util.UUID;

import jakarta.persistence.LockModeType;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import com.prodwatch.api.entity.Ecosystem;

public interface EcosystemRepository extends JpaRepository<Ecosystem, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from Ecosystem e where e.id = :id")
    Optional<Ecosystem> findForUpdateById(UUID id);
}
