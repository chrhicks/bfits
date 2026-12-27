export const LICENCE_NAME = 'CC BY-NC 3.0 IGO'
export const LICENCE_ADDRESS = 'https://creativecommons.org/licenses/by-nc/3.0/igo/'

export const CREDIT =
  'This work has made use of data from the European Space Agency (ESA) mission Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing and Analysis Consortium (DPAC, https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement.'

export const CHANGES =
  'bfits changed the data: the sampled mean spectra of Gaia DR3 were fitted with 172 points every 4 nm from 336 to 1020 nm and stored with one byte per point, G was calculated from each spectrum, and the flux errors were left out.'

export const CITATIONS: ReadonlyArray<string> = [
  'Gaia Collaboration, T. Prusti et al. (2016), The Gaia mission, A&A 595, A1, https://doi.org/10.1051/0004-6361/201629272',
  'Gaia Collaboration, A. Vallenari et al. (2023), Gaia Data Release 3: Summary of the content and survey properties, A&A 674, A1, https://doi.org/10.1051/0004-6361/202243940',
]

export const LICENCE_TEXT = `The star data in this folder comes from the European Space Agency (ESA) and is licensed under
${LICENCE_NAME} (Creative Commons Attribution-NonCommercial 3.0 IGO).

Licence: ${LICENCE_ADDRESS}
ESA's page: https://www.cosmos.esa.int/web/gaia-users/license

Commercial use needs ESA's permission. The licence covers the data, not the bfits program.

Changes

${CHANGES}

Credit

${CREDIT}

Please cite

${CITATIONS.map(citation => `- ${citation}`).join('\n')}
`
