// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/**
 * @title FinalCertificateBaseline
 * @notice Evaluation-only baseline representing an end-of-chain EPR
 *      certificate registry: the full custody lifecycle is not recorded;
 *      only one final certificate is written on-chain per batch.
 *      Used solely for gas/cost comparison in `eval/bench.js`; not deployed
 *      or used by the CustodyChain application.
 */
contract FinalCertificateBaseline {
    enum WasteCategory {
        Mobile,
        Laptop,
        Battery,
        PCB,
        Other
    }

    struct Certificate {
        uint256 certificateId;
        uint8 wasteCategory;
        uint256 weightKg;
        address issuer;
        uint256 issuedAt;
    }

    uint256 public nextCertificateId = 1;
    mapping(uint256 => Certificate) private s_certificates;

    event CertificateIssued(
        uint256 indexed certificateId,
        address indexed issuer,
        uint8 wasteCategory,
        uint256 weightKg,
        uint256 issuedAt
    );

    function issueCertificate(
        WasteCategory _wasteCategory,
        uint256 _weightKg
    ) external returns (uint256 certificateId) {
        require(_weightKg > 0, "InvalidWeight");
        certificateId = nextCertificateId++;
        s_certificates[certificateId] = Certificate({
            certificateId: certificateId,
            wasteCategory: uint8(_wasteCategory),
            weightKg: _weightKg,
            issuer: msg.sender,
            issuedAt: block.timestamp
        });
        emit CertificateIssued(
            certificateId,
            msg.sender,
            uint8(_wasteCategory),
            _weightKg,
            block.timestamp
        );
    }

    function getCertificate(
        uint256 _certificateId
    ) external view returns (Certificate memory) {
        require(_certificateId != 0 && _certificateId < nextCertificateId, "NotFound");
        return s_certificates[_certificateId];
    }
}
