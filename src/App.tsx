// 앱 전역 상태와 페이지 전환을 관리하는 루트 컴포넌트
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import { Leaf } from "lucide-react";
import HomePage from "./pages/Home";
import GroupManagePage from "./pages/GroupManage";
import InvitePage from "./pages/Invite";
import MyPage from "./pages/MyPage";
import BottomTab from "./components/BottomTab";
import {
  Mission,
  MissionsRecord,
  PersonalMissionEntry,
  PageType,
  WeekDay,
  GroupParticipant,
  Profile,
} from "./types";
import { safeStorage } from "./storage";
import ErrorToast from "./components/ErrorToast";
import AddMissionModal from "./components/AddMissionModal";
import GroupDetailModal from "./components/GroupDetailModal";
import LeaveConfirmModal from "./components/LeaveConfirmModal";
import {
  generateWeekDays as createWeekDays,
  isToday as isTodayDate,
  formatDateLabel,
  getTodayKST,
} from "./utils/date";
import {
  FRONTEND_MISSIONS,
} from "./constants/missions";
import { calculateStreak, countTotalMissions } from "./utils/missions";
import { INITIAL_FRIENDS } from "./constants/users";
import { STORAGE_KEYS } from "./constants/storage";
import { api, friendApi, groupMissionApi, request } from "./api";
import RankingPage from "./pages/Ranking";
import type { User, Friend } from "./api/types";
import { applyGroups, applyPersonal, useMissionChecks } from "./useMissionChecks";
import { loadHistory } from "./utils/personalMissionsStorage";

interface HomeData {
  user: User;
  missions: MissionsRecord;
  groups: Mission[];
  recommended: Mission[];
  friends: Friend[];
}

const GROUP_CACHE_TTL = 30 * 1000;
const GROUP_CACHE_BASE_KEY = "group:base";

function App() {
  // ===== State =====
  const [userName, setUserName] = useState("");
  const [profileColor, setProfileColor] = useState("bg-green-300");
  const [profileAvatar, setProfileAvatar] = useState("sprout");
  const [userBio, setUserBio] = useState("친환경 실천 중!");
  const [userId, setUserId] = useState<number | undefined>(undefined);
  const [savedMissions, setMissions] = useState<MissionsRecord>({});
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [showAddMission, setShowAddMission] = useState(false);

  const allAvailableMissions = FRONTEND_MISSIONS;

  const [editingRoutines, setEditingRoutines] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [ready, setReady] = useState(false);

  const normalizeParticipants = useCallback((participants: any): GroupParticipant[] => {
    if (!Array.isArray(participants)) return [];
    return (
      participants
        .map((participant, index) => {
        if (!participant) return null;
        if (typeof participant === "string") {
          return {
            id: index,
            name: participant,
            profile_color: "bg-gray-300",
          };
        }
        const name =
          typeof participant.name === "string" && participant.name.trim().length > 0
            ? participant.name
            : `그룹원 ${index + 1}`;
        return {
          id: Number(participant.id ?? index),
          name,
          profile_color:
            participant.profile_color ||
            participant.color ||
            "bg-gray-300",
          profile_avatar: participant.profile_avatar || participant.profileAvatar,
        };
        })
        .filter(Boolean) as GroupParticipant[]
    );
  }, []);

  const normalizeMissionParticipants = useCallback((mission: Mission | any): Mission => {
    return {
      ...(mission || {}),
      participants: normalizeParticipants(mission?.participants),
    } as Mission;
  }, [normalizeParticipants]);
  
  // API 호출 중복 방지를 위한 로딩 상태 추적
  const groupMissionCacheRef = useRef<Map<string, { data: Mission[]; timestamp: number }>>(new Map());
  const groupRequestRef = useRef(0);
  const followTodayRef = useRef(true);

  const [activeTab, setActiveTab] = useState<"personal" | "group">("personal");
  const [selectedGroupMission, setSelectedGroupMission] =
    useState<Mission | null>(null);
  const [currentPage, setCurrentPage] = useState<PageType>("home");
  const [weekDays, setWeekDays] = useState<WeekDay[]>([]);
  const [myGroupMissions, setMyGroupMissions] = useState<Mission[]>([]);
  const [recommendedGroupMissions, setRecommendedGroupMissions] = useState<Mission[]>([]);
  const [leaveTarget, setLeaveTarget] = useState<Mission | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [messageTone, setMessageTone] = useState<"error" | "success">("error");
  const [friends, setFriends] = useState<Profile[]>(INITIAL_FRIENDS);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [selectedInvitees, setSelectedInvitees] = useState<number[]>([]);
  const [selectedInviteGroupId, setSelectedInviteGroupId] = useState<number | null>(null);
  const [sendingInvites, setSendingInvites] = useState(false);

  const updateSelectedDate = useCallback(
    (nextDate: string | null, options?: { followToday?: boolean }) => {
      if (typeof nextDate === "string") {
        if (options?.followToday) {
          followTodayRef.current = true;
        } else {
          followTodayRef.current = nextDate === getTodayKST();
        }
      } else {
        followTodayRef.current = false;
      }
      setSelectedDate(nextDate);
    },
    [setSelectedDate]
  );

  // ===== 헬퍼 함수들 =====
  const showError = useCallback((message: string) => {
    setMessageTone("error");
    setErrorMessage(message);
    setTimeout(() => setErrorMessage(""), 3000);
  }, []);
  const showSuccess = useCallback((message: string) => {
    setMessageTone("success");
    setErrorMessage(message);
    setTimeout(() => setErrorMessage(""), 3000);
  }, []);


  const { pending, enqueue } = useMissionChecks(ready && !editingRoutines, changes => {
    if (changes.some(c => c.kind === "personal")) {
      setMissions(prev => applyPersonal(prev, changes));
    }
    if (changes.some(c => c.kind === "group")) {
      groupMissionCacheRef.current.clear();
      setMyGroupMissions(prev => applyGroups(prev, selectedDate, changes));
    }
  }, showError);

  const edits = useMemo(() => Object.values(pending), [pending]);
  const saving = editingRoutines || edits.length > 0;
  const missions = useMemo(() => applyPersonal(savedMissions, edits), [savedMissions, edits]);
  const currentMissionsMemo = useMemo(
    () => (selectedDate ? missions[selectedDate] || [] : []),
    [selectedDate, missions]
  );
  const visibleGroups = useMemo(() => applyGroups(myGroupMissions, selectedDate, edits),
    [myGroupMissions, selectedDate, edits]);

  const loadInviteCandidates = useCallback(async () => {
    try {
      setLoadingFriends(true);
      const list = await friendApi.getRandomCandidates(3);
      const normalized = Array.isArray(list)
        ? list.map((friend) => ({
            id: friend.id,
            name: friend.name,
            activeDays: friend.activeDays ?? 0,
            profileColor: friend.profileColor || "bg-gray-300",
            profileAvatar: friend.profileAvatar,
          }))
        : [];
      setFriends(normalized);
      setSelectedInvitees([]);
    } catch (error) {
      console.error("초대 후보 로드 실패:", error);
      showError("초대 후보를 불러오지 못했어요");
    } finally {
      setLoadingFriends(false);
    }
  }, [showError]);

  const refreshHistory = useCallback(async () => {
    const data = await loadHistory();
    setMissions(data);
  }, []);

  const saveMyGroups = async (groups: Mission[]) => {
    try {
      await safeStorage.set(
        STORAGE_KEYS.myGroupMissions,
        JSON.stringify(groups)
      );
    } catch {
      showError("그룹 저장에 실패했어요");
    }
  };

  const saveUserProfile = async (
    name: string,
    color: string,
    bio: string,
    avatar: string
  ) => {
    try {
      await api("/users/me", {
        method: "PUT",
        body: JSON.stringify({ name, profile_color: color, profile_avatar: avatar, bio }),
      });
      setUserName(name);
      setProfileColor(color);
      setProfileAvatar(avatar);
      setUserBio(bio);
      await safeStorage.set(STORAGE_KEYS.userName, name);
      await safeStorage.set(STORAGE_KEYS.profileColor, color);
      await safeStorage.set(STORAGE_KEYS.profileAvatar, avatar);
      await safeStorage.set(STORAGE_KEYS.userBio, bio);
      return true;
    } catch {
      showError("프로필 저장에 실패했어요");
      return false;
    }
  };

  const getGroupCacheKey = (dateStr?: string | null) =>
    dateStr ? `group:${dateStr}` : GROUP_CACHE_BASE_KEY;

  const fetchMyGroups = useCallback(
    async (dateStr?: string | null, options?: { force?: boolean }) => {
      const requestNumber = ++groupRequestRef.current;
      const forceReload = options?.force ?? false;
      const cacheKey = getGroupCacheKey(dateStr);

      if (!forceReload) {
        const cached = groupMissionCacheRef.current.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < GROUP_CACHE_TTL) {
          setMyGroupMissions(cached.data);
          return cached.data;
        }
      } else {
        groupMissionCacheRef.current.delete(cacheKey);
      }

      const groups = await groupMissionApi.getMyGroups(dateStr || undefined);
      const normalized = groups.map((mission: Mission) => normalizeMissionParticipants(mission));
      if (requestNumber === groupRequestRef.current) {
        groupMissionCacheRef.current.set(cacheKey, { data: normalized, timestamp: Date.now() });
        setMyGroupMissions(normalized);
      }
      return normalized;
    },
    [normalizeMissionParticipants]
  );

  const updateRoutines = async (save: () => Promise<void>) => {
    if (saving || !ready) return;
    setEditingRoutines(true);
    try {
      await save();
    } catch (error) {
      setMissions(missions);
      showError(error instanceof Error && "status" in error
        ? error.message : "저장 여부를 확인할 수 없어요. 다시 시도해 주세요.");
      await refreshHistory().catch(() => setLoadFailed(true));
    } finally {
      setEditingRoutines(false);
    }
  };

  const deleteMission = (index: number) => updateRoutines(async () => {
    const target = currentMissionsMemo[index];
    if (!target?.dayMissionId) return;
    const pending = { ...missions };
    for (const { fullDate } of weekDays) {
      pending[fullDate] = (missions[fullDate] || []).filter(m =>
        m.missionId !== target.missionId || m.submission !== target.submission);
    }
    setMissions(pending);
    setMissions(await request<MissionsRecord>("/routines/" + target.dayMissionId, { method: "DELETE" }));
  });

  const toggleMission = (entry: PersonalMissionEntry) => {
    if (!ready || !selectedDate) return;
    enqueue({ kind: "personal", day: selectedDate, id: entry.missionId,
      submission: entry.submission, completed: !entry.completed });
  };

  const handleAddMissionSelections = ({ missionIds }: { missionIds: number[] }) =>
    updateRoutines(async () => {
      if (!selectedDate) return;
      const items = FRONTEND_MISSIONS.flatMap(category =>
        category.submissions.filter(sub => missionIds.includes(sub.id))
          .map(sub => ({ missionId: category.id, submission: sub.label })));
      if (!items.length || items.length > 3) {
        showError("미션을 1~3개 선택해 주세요.");
        return;
      }
      const pending = { ...missions };
      for (const { fullDate } of weekDays) {
        if (fullDate < selectedDate) continue;
        const current = missions[fullDate] || [];
        if (current.some(m => items.some(item => m.submission === item.submission))) {
          showError("이미 추가된 루틴이 있어요.");
          return;
        }
        if (current.length + items.length > 3) {
          showError("하루 최대 3개까지 추가할 수 있어요.");
          return;
        }
        // Checks on temporary rows are queued until creation succeeds.
        pending[fullDate] = [...current, ...items.map((m, index) =>
          ({ ...m, completed: false, dayMissionId: -1 - index }))];
      }
      setMissions(pending);
      setShowAddMission(false);
      const next = await request<MissionsRecord>("/routines", {
        method: "POST", body: JSON.stringify({ start: selectedDate, items }),
      });
      setMissions(next);
      showSuccess("주간 루틴이 추가되었어요!");
    });

  const formatSelectedDate = () => formatDateLabel(selectedDate);
  const isPerfectDay = (date: string) =>
    Boolean(missions[date]?.length && missions[date].every(m => m.completed));
  const isInMyGroups = (id: number): boolean =>
    myGroupMissions.some((m) => m.id === id);

  const joinGroup = async (mission: Mission) => {
    if (isInMyGroups(mission.id)) return;
    if (mission.participants.length >= 3) {
      showError("그룹 미션은 최대 3명까지 참여할 수 있어요");
      return;
    }
    
    try {
      const updatedGroup = await groupMissionApi.joinGroup(mission.id);
      const normalized = normalizeMissionParticipants(updatedGroup);
      const next = [...myGroupMissions, normalized];
      setMyGroupMissions(next);
      saveMyGroups(next);
      groupMissionCacheRef.current.clear();
    } catch (error: any) {
      const status = (error as any)?.status;
      if (status === 409) {
        showError("이미 이 그룹에 참여 중입니다.");
      } else if (status === 400) {
        showError(error.message || "그룹 참여 조건을 만족하지 않습니다.");
      } else if (status === 404) {
        showError("그룹을 찾을 수 없습니다.");
      } else {
        showError(error.message || "그룹 참여에 실패했어요");
      }
    }
  };

  const leaveGroup = async (missionId: number) => {
    try {
      await groupMissionApi.leaveGroup(missionId);
      const next = myGroupMissions.filter((m) => m.id !== missionId);
      setMyGroupMissions(next);
      saveMyGroups(next);
      groupMissionCacheRef.current.clear();
      if (selectedGroupMission && selectedGroupMission.id === missionId) {
        setSelectedGroupMission(null);
      }
    } catch (error: any) {
      showError(error.message || "그룹 나가기에 실패했어요");
    }
  };

  const createGroup = async (name: string, color: string) => {
    try {
      // 그룹 생성
      const newGroup = await groupMissionApi.createGroup(name, color);
      
      // 생성 후 자동으로 참여
      const joinedGroup = await groupMissionApi.joinGroup(newGroup.id);
      const normalizedJoined = normalizeMissionParticipants(joinedGroup);
      
      // 내 그룹 목록에 추가
      const next = [...myGroupMissions, normalizedJoined];
      setMyGroupMissions(next);
      saveMyGroups(next);
      groupMissionCacheRef.current.clear();
      
      // 추천 그룹 목록 새로고침
      try {
        const recommended = await groupMissionApi.getRecommended();
        setRecommendedGroupMissions(
          recommended.map((mission: Mission) => normalizeMissionParticipants(mission))
        );
      } catch (err) {
        console.warn("추천 그룹 목록 새로고침 실패", err);
      }
      
      showSuccess("그룹이 생성되고 참여되었어요!");
    } catch (error: any) {
      const status = (error as any)?.status;
      if (status === 400) {
        showError(error.message || "그룹 생성 조건을 만족하지 않습니다.");
      } else {
        showError(error.message || "그룹 생성에 실패했어요");
      }
      throw error;
    }
  };

  const deleteGroup = async (missionId: number) => {
    if (!window.confirm("정말 이 그룹을 삭제하시겠어요? 삭제된 그룹은 복구할 수 없습니다.")) {
      return;
    }

    try {
      await groupMissionApi.deleteGroup(missionId);
      
      // 내 그룹 목록에서 제거
      const next = myGroupMissions.filter((m) => m.id !== missionId);
      setMyGroupMissions(next);
      saveMyGroups(next);
      groupMissionCacheRef.current.clear();
      
      // 선택된 그룹이 삭제된 경우 초기화
      if (selectedGroupMission && selectedGroupMission.id === missionId) {
        setSelectedGroupMission(null);
      }
      
      showSuccess("그룹이 삭제되었어요");
    } catch (error: any) {
      const status = (error as any)?.status;
      if (status === 403) {
        showError("그룹을 만든 사람만 삭제할 수 있어요");
      } else if (status === 404) {
        showError("그룹을 찾을 수 없습니다");
      } else {
        showError(error.message || "그룹 삭제에 실패했어요");
      }
    }
  };

  const toggleInvitee = (id: number) => {
    setSelectedInvitees((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]
    );
  };

  const handleSelectInviteGroup = (groupId: number) => {
    if (selectedInviteGroupId === groupId) return;
    setSelectedInviteGroupId(groupId);
    setSelectedInvitees([]);
  };

  const handleSelectDate = useCallback(
    (date: string) => {
      updateSelectedDate(date);
    },
    [updateSelectedDate]
  );

  const handleSendInvites = async () => {
    if (!selectedInviteGroupId) {
      showError("초대할 그룹을 선택해주세요.");
      return;
    }
    if (selectedInvitees.length === 0) {
      showError("초대할 친구를 선택해주세요.");
      return;
    }

    try {
      setSendingInvites(true);
      await friendApi.sendInvite(selectedInviteGroupId, selectedInvitees);
      showSuccess("초대를 보냈어요!");
      setSelectedInvitees([]);
    } catch (error: any) {
      console.error("초대 전송 실패:", error);
      showError(error?.message || "초대 전송에 실패했어요");
    } finally {
      setSendingInvites(false);
    }
  };

  // ===== Effects =====

  // 날짜가 바뀌면 달력/선택 날짜를 자동 진행 (오늘을 보고 있는 경우)
  useEffect(() => {

    let lastKnownToday = getTodayKST();

    const checkDayChange = () => {
      const currentToday = getTodayKST();
      if (currentToday === lastKnownToday) {
        return;
      }

      lastKnownToday = currentToday;
      setWeekDays(createWeekDays(new Date(currentToday)));

      if (followTodayRef.current) {
        updateSelectedDate(currentToday, { followToday: true });
      }
    };

    const intervalId = window.setInterval(checkDayChange, 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [updateSelectedDate]);

  const started = useRef(false);
  const initialize = useCallback(async () => {
    setLoadFailed(false);
    try {
      const day = getTodayKST();
      const data = await request<HomeData>("/home?day=" + day);
      const me = data.user;
      setUserName(me.name);
      setUserId(me.id);
      setProfileColor(me.profile_color);
      setProfileAvatar(me.profile_avatar);
      setUserBio(me.bio || "");
      try {
        setMissions(await loadHistory(data.missions));
      } catch {
        setMissions(data.missions);
        showError("기존 기록 일부를 가져올 수 없어요. 브라우저에 원본이 남아 있어요.");
      }
      const groups = data.groups.map(normalizeMissionParticipants);
      groupMissionCacheRef.current.set(getGroupCacheKey(day), { data: groups, timestamp: Date.now() });
      setMyGroupMissions(groups);
      setRecommendedGroupMissions(data.recommended.map(normalizeMissionParticipants));
      setFriends(data.friends.map(friend => ({ ...friend, profileColor: friend.profileColor || "bg-gray-300" })));
      setReady(true);
    } catch {
      setLoadFailed(true);
    }
  }, [normalizeMissionParticipants, showError]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const today = getTodayKST();
    updateSelectedDate(today, { followToday: true });
    setWeekDays(createWeekDays(new Date(today)));
    void initialize();
  }, [initialize, updateSelectedDate]);

  useEffect(() => {
    if (!selectedDate || !ready) return;
    setMyGroupMissions([]);
    fetchMyGroups(selectedDate).catch(() => showError("그룹 미션을 불러오지 못했어요."));
  }, [selectedDate, ready, fetchMyGroups, showError]);

  useEffect(() => {
    if (myGroupMissions.length === 0) {
      setSelectedInviteGroupId(null);
      setSelectedInvitees([]);
      return;
    }

    if (!selectedInviteGroupId) {
      setSelectedInviteGroupId(myGroupMissions[0].id);
      return;
    }

    const exists = myGroupMissions.some(
      (mission) => mission.id === selectedInviteGroupId
    );
    if (!exists) {
      setSelectedInviteGroupId(myGroupMissions[0].id);
      setSelectedInvitees([]);
    }
  }, [myGroupMissions, selectedInviteGroupId]);

  if (loadFailed) {
    return <main className="page" aria-live="polite">
      <h1>Zero Waste Routine</h1>
        <p>내 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p>
        <button className="primary-button" onClick={() => { setReady(false); void initialize(); }}>다시 시도</button>
    </main>;
  }

  // ===== 렌더 =====
  const totalMissionsCount = countTotalMissions(missions);
  const currentStreak = calculateStreak(missions);

  return (
    <div className="app-shell">
      <a href="#main-content" className="skip-link">본문으로 이동</a>
      <header className="app-header">
        <div className="brand"><Leaf size={23} aria-hidden="true" /><span>Zero Waste<span className="brand-detail">Routine</span></span></div>
        <span className="brand-note" role="status">{saving ? "저장 중…" : ready ? "작은 실천, 더 나은 내일" : "기록을 불러오는 중…"}</span>
      </header>
      <ErrorToast message={errorMessage} tone={messageTone} />

      <div
        className="app-content"
      >
        <main id="main-content" tabIndex={-1} key={currentPage}>
          {currentPage === "home" && (
            <HomePage
              ready={ready}
              userName={userName}
              profileColor={profileColor}
              profileAvatar={profileAvatar}
              userId={userId}
              weekDays={weekDays}
              selectedDate={selectedDate}
              setSelectedDate={handleSelectDate}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              formatDate={formatSelectedDate}
              isToday={isTodayDate}
              isPerfectDay={isPerfectDay}
              currentMissions={currentMissionsMemo}
              allAvailableMissions={allAvailableMissions}
              deleteMission={deleteMission}
              setShowAddMission={setShowAddMission}
              myGroupMissions={visibleGroups}
              setSelectedGroupMission={setSelectedGroupMission}
              currentStreak={currentStreak}
              onProfileClick={() => setCurrentPage("mypage")}
              onToggle={toggleMission}
              saving={saving}
              dateLocked={editingRoutines || edits.some(edit => edit.kind === "group")}
              onGroupCheck={(id, completed) => {
                if (ready && selectedDate) enqueue({ kind: "group", day: selectedDate, id, completed });
              }}
            />
          )}

          {currentPage === "groupmanage" && (
              <GroupManagePage
                myGroupMissions={myGroupMissions}
                recommendedMissions={recommendedGroupMissions}
              isInMyGroups={isInMyGroups}
              joinGroup={joinGroup}
              setSelectedGroupMission={setSelectedGroupMission}
              setLeaveTarget={setLeaveTarget}
              onCreateGroup={createGroup}
              onDeleteGroup={deleteGroup}
              currentUserId={userId}
            />
          )}

          {currentPage === "ranking" && (
            <RankingPage
              saving={saving}
              userName={userName}
              userId={userId}
              profileColor={profileColor}
              profileAvatar={profileAvatar}
            />
          )}

          

          {currentPage === "invite" && (
            <InvitePage
              friends={friends}
              selectedInvitees={selectedInvitees}
              toggleInvitee={toggleInvitee}
              sendingInvites={sendingInvites}
              sendInvites={handleSendInvites}
              groups={myGroupMissions}
              selectedGroupId={selectedInviteGroupId}
              onSelectGroup={handleSelectInviteGroup}
              loadingFriends={loadingFriends}
              onRefreshFriends={loadInviteCandidates}
            />
          )}

          {currentPage === "mypage" && (
            <MyPage
              userName={userName}
              totalMissionsCount={totalMissionsCount}
              currentStreak={currentStreak}
              profileColor={profileColor}
              profileAvatar={profileAvatar}
              userBio={userBio}
              onSaveProfile={saveUserProfile}
            />
          )}
        </main>

        <BottomTab disabled={!ready} currentPage={currentPage} setCurrentPage={(page) => {
          setCurrentPage(page);
          window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
        }} />
      </div>

      <AddMissionModal
        visible={showAddMission}
        loading={!ready || saving}
        availableMissions={allAvailableMissions}
        onAdd={handleAddMissionSelections}
        onClose={() => {
          setShowAddMission(false);
        }}
      />

      <GroupDetailModal
        mission={selectedGroupMission}
        isInMyGroups={isInMyGroups}
        onJoin={joinGroup}
        onLeave={leaveGroup}
        onClose={() => setSelectedGroupMission(null)}
        currentUserId={userId}
        userName={userName}
        profileColor={profileColor}
        profileAvatar={profileAvatar}
      />

      <LeaveConfirmModal
        mission={leaveTarget}
        onCancel={() => setLeaveTarget(null)}
        onConfirm={(id) => {
          leaveGroup(id);
          setLeaveTarget(null);
        }}
      />
    </div>
  );
}

export default App;

