export const DUONEST_PROJECT_ID = 'duonest-38dc2'
export const DUONEST_WEB_API_KEY = 'AIzaSyBrxtidFifD4vlf9OPSu9jkMWJLVsJAKV8'

export function databaseUrlForProject(projectId?: string) {
  return projectId === DUONEST_PROJECT_ID
    ? 'https://duonest-38dc2-default-rtdb.europe-west1.firebasedatabase.app'
    : undefined
}
